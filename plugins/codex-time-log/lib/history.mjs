import { createReadStream, readdirSync, existsSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import * as zlib from 'node:zlib';
import { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { codexHome, safeBranch } from './config.mjs';
import { safeId, validTime, saveHistory } from './events.mjs';
import { dayKey } from './report.mjs';
import { repositoryAt, sharedContext, classifyInput, namedReferences, ticketFromReferences, branchLabel } from './shared-context.mjs';

export function findRollouts(home = codexHome()) {
  const files = [];
  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) walk(path);
      else if (item.isFile() && /^rollout-.*\.jsonl(?:\.zst)?$/.test(item.name)) files.push(path);
    }
  }
  walk(join(home, 'sessions')); walk(join(home, 'archived_sessions'));
  return files.sort();
}

async function* records(file) {
  let input, done = Promise.resolve(), failure;
  if (file.endsWith('.zst')) {
    if (typeof zlib.createZstdDecompress === 'function') {
      input = new PassThrough();
      done = pipeline(createReadStream(file), zlib.createZstdDecompress(), input).catch(e => { failure = e; });
    } else {
      const child = spawn('zstd', ['-dc', '--', file], { windowsHide: true, stdio: ['ignore','pipe','ignore'] });
      input = child.stdout;
      done = new Promise(resolve => {
        child.on('error', e => { failure = Error('zstd decoder unavailable: use Node 22.15+ or install zstd'); resolve(); });
        child.on('close', code => { if (code && !failure) failure = Error('zstd failed (' + code + ')'); resolve(); });
      });
    }
  } else input = createReadStream(file, 'utf8');
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) yield line;
  } finally {
    lines.close();
    if (!input.readableEnded) input.destroy();
    await done;
  }
  if (failure) throw failure;
}

function stableId(key) {
  return 'codex:' + createHash('sha256').update(String(key)).digest('hex').slice(0, 32);
}

function textContent(p) {
  if (!Array.isArray(p.content)) return typeof p.content === 'string' ? p.content : '';
  const m = p.internal_chat_message_metadata_passthrough;
  return p.content.filter((c,i) => c?.type === 'input_text' &&
    (!m?.content_item_kinds || m.content_item_kinds[i] === 'user.text') &&
    (!m?.content_item_metadata?.[i]?.provenance || m.content_item_metadata[i].provenance.type === 'user'))
    .map(c => c.text || '').join('\n');
}

// Only explicit user messages create inputs. Task boundaries are never prompts.
export async function parseRollout(file, config) {
  let session = null, parent = null, cwd = null, homeRepo = null, recordedBranch = null;
  let context = null, model = null, turn = null, active = false, carried = null, lineNo = 0, lastWork = null;
  const events = [], seenMessages = new Set(), repoCache = new Map(), recentMessages = [];
  function ctx(path) {
    if (!repoCache.has(path)) repoCache.set(path, sharedContext(path, config, {
      historical: true, recordedBranch, homeRepository: homeRepo
    }));
    return repoCache.get(path);
  }
  function add(event, ts, key, actor, extra = {}) {
    if (!session || !context || !validTime(ts)) return null;
    const fromBranch = branchLabel(context.branch, config);
    const entry = { schema: 'timelog.event/1', id: stableId(key), ts: new Date(ts).toISOString(),
      tool: 'codex', session, ...(parent ? { parent_session: parent } : {}),
      ...(turn ? { turn } : {}), event, actor, ...context, model,
      ticket: carried || fromBranch || null, ticket_source: carried ? 'earlier_prompt' : fromBranch ? 'branch' : null,
      source: 'history', quality: 'observed', ...extra };
    events.push(entry); return entry;
  }
  function input(p, ts, fallback) {
    const id = p.id || fallback;
    if (seenMessages.has(id)) return;
    seenMessages.add(id);
    const text = textContent(p);
    if (!text.trim()) return;
    if (fallback) recentMessages.push({ text, time: Date.parse(ts) });
    const metadata = p.internal_chat_message_metadata_passthrough;
    const provenance = metadata?.content_item_kinds?.includes('user.text') ? 'user' :
      metadata?.content_item_metadata?.find(x => x?.provenance)?.provenance?.type;
    const cl = parent ? { actor: 'automated', input_type: 'handoff' } : classifyInput(text, config, { provenance });
    const refs = config.privacy.referenceDetection && config.privacy.historicalReferenceDetection ? namedReferences(text, config) : [];
    const named = ticketFromReferences(refs);
    if (cl.actor === 'human' && named) carried = named;
    const branchTicket = branchLabel(context.branch, config);
    const ticket = named || carried || branchTicket;
    const ticketSource = named ? 'prompt' : carried ? 'earlier_prompt' : branchTicket ? 'branch' : null;
    add('input', ts, 'message:' + id, cl.actor, { input_type: cl.input_type,
      ...(refs.length ? { references: refs } : {}), ticket, ticket_source: ticketSource,
      quality: provenance ? 'observed' : 'inferred' });
  }
  for await (const line of records(file)) {
    lineNo++;
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch { throw Error('Invalid JSON at line ' + lineNo); }
    const p = r.payload;
    if (!p || typeof p !== 'object') continue;
    if (r.type === 'session_meta' && !session) {
      if (!safeId(p.id || p.session_id) || typeof p.cwd !== 'string') continue;
      session = p.id || p.session_id; cwd = p.cwd;
      const sub = p.source?.subagent?.thread_spawn;
      parent = safeId(sub?.parent_thread_id) ? sub.parent_thread_id : null;
      homeRepo = repositoryAt(cwd);
      recordedBranch = safeBranch(p.git?.branch);
      context = ctx(cwd);
      add('session_start', r.timestamp || p.timestamp, 'session:' + session, 'agent');
      continue;
    }
    if (!session) continue;
    const key = r.timestamp + ':' + (p.id || p.item?.id || p.type || r.type);
    if (r.type === 'turn_context') {
      turn = safeId(p.turn_id) ? p.turn_id : turn;
      if (typeof p.cwd === 'string' && p.cwd) { cwd = p.cwd; context = ctx(cwd); }
      model = typeof p.model === 'string' && /^[\w.:-]{1,100}$/.test(p.model) ? p.model : null;
      continue;
    }
    if (r.type === 'event_msg' && p.type === 'task_started') {
      turn = safeId(p.turn_id) ? p.turn_id : null; active = true; lastWork = null; continue;
    }
    if (r.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      const mt = p.internal_chat_message_metadata_passthrough?.turn_id;
      if (safeId(mt)) turn = mt;
      input(p, r.timestamp, key);
      lastWork = null;
      continue;
    }
    if (r.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage') {
      // The UI item and response_item have different IDs for the same message.
      if (p.item.id && seenMessages.has(p.item.id)) continue;
      const item = { ...p.item, content: Array.isArray(p.item.content)
        ? p.item.content.map(c => ({ ...c, type: 'input_text' })) : p.item.content };
      const text = textContent(item), time = Date.parse(r.timestamp);
      if (recentMessages.some(m => m.text === text && Math.abs(time - m.time) < 5000)) continue;
      if (p.item.id) input(item, r.timestamp, key);
      continue;
    }
    if (r.type === 'event_msg' && ['task_complete','turn_aborted'].includes(p.type)) {
      const endTurn = safeId(p.turn_id) ? p.turn_id : turn;
      turn = endTurn;
      add('agent_end', r.timestamp, key + ':end', 'agent');
      if (p.type === 'turn_aborted') add('input', r.timestamp, key + ':interrupt', 'human', { input_type: 'interruption' });
      active = false; turn = null; lastWork = null; continue;
    }
    const work = (r.type === 'response_item' && ['reasoning','function_call','function_call_output',
      'custom_tool_call','custom_tool_call_output'].includes(p.type)) ||
      (r.type === 'response_item' && p.type === 'message' && p.role === 'assistant') ||
      (r.type === 'event_msg' && p.type === 'item_completed' && p.item &&
        !['UserMessage','ContextCompaction'].includes(p.item.type));
    if (active && work && validTime(r.timestamp)) {
      const stamp = Date.parse(r.timestamp);
      if (lastWork !== null && stamp > lastWork && stamp - lastWork <= config.breakThresholdSeconds * 1000) {
        for (let t = lastWork + 30000; t < stamp; t += 30000)
          add('agent_activity', new Date(t).toISOString(), key + ':bridge:' + t, 'agent', { quality: 'inferred' });
      }
      // Completed tools can provide a measured execution span. Fill only that
      // span, never an unobserved gap between task start and completion.
      const start = p.started_at_ms, end = p.completed_at_ms;
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= 86400000) {
        for (let t = start; t < end; t += 30000)
          add('agent_activity', new Date(t).toISOString(), key + ':span:' + t, 'agent');
      }
      add('agent_activity', r.timestamp, key + ':activity', 'agent');
      lastWork = stamp;
    }
  }
  events.sort((a,b) => Date.parse(a.ts) - Date.parse(b.ts));
  return events;
}

export async function backfill(config, { from, to, commit = false, home = codexHome() } = {}) {
  const files = findRollouts(home), skipped = [], seen = new Set();
  let read = 0, imported = 0, events = 0;
  for (const file of files) {
    try {
      const parsed = await parseRollout(file, config);
      if (!parsed.length) throw Error('No supported session metadata');
      read++;
      const session = parsed[0].session;
      if (seen.has(session)) continue;
      seen.add(session);
      if (!parsed.some(e => { const d = dayKey(e.ts, config.timeZone); return (!from || d >= from) && (!to || d <= to); })) continue;
      if (commit) saveHistory(config.directory, session, parsed);
      imported++; events += parsed.length;
    } catch (e) { skipped.push({ file: relative(home, file), reason: e.code || e.message }); }
  }
  const summary = { tool: 'codex', files_found: files.length, files_read: read, files_skipped: skipped.length };
  if (commit) {
    mkdirSync(config.directory, { recursive: true, mode: 0o700 });
    const dest = join(config.directory, 'import.json'), tmp = dest + '.' + randomUUID() + '.tmp';
    writeFileSync(tmp, JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, dest);
    writeFileSync(join(config.directory, 'import-skipped.json'), JSON.stringify(skipped, null, 2) + '\n', { mode: 0o600 });
  }
  return { ...summary, imported, events, skipped };
}
