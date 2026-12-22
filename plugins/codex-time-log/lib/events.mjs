import { mkdirSync, appendFileSync, readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { detectContext, matchTicket } from './config.mjs';
import { extractReferences } from './references.mjs';

export const eventNames = new Set(['SessionStart', 'UserPromptSubmit', 'Stop', 'Interrupt', 'SessionEnd']);
export const validTime = t => typeof t === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(t) && Number.isFinite(Date.parse(t));
export const safeId = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
export function makeLiveEvent(input, config, now = new Date()) {
  if (!config.enabled || !input || input.agent_id || !eventNames.has(input.hook_event_name) || !safeId(input.session_id) ||
      typeof input.cwd !== 'string' || !input.cwd || input.cwd.includes('\0')) return null;
  const context = detectContext(input.cwd, config);
  if (!config.privacy.storeRepositoryRoot) delete context.repositoryRoot;
  if (!context.ticket && input.hook_event_name === 'UserPromptSubmit' && config.privacy.promptTicketDetection)
    context.ticket = matchTicket(input.prompt, config);
  const model = typeof input.model === 'string' && /^[a-zA-Z0-9._:-]{1,100}$/.test(input.model) ? input.model : null;
  return { ts: now.toISOString(), event: input.hook_event_name, session: input.session_id,
    ...context, model, turn: safeId(input.turn_id) ? input.turn_id : null, source: 'live', quality: 'observed',
    ...(input.hook_event_name === 'UserPromptSubmit' && config.privacy.referenceDetection
      ? { references: extractReferences(input.prompt, 'live-user') } : {}) };
}

export function appendLive(directory, event) {
  const dir = join(directory, 'live');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, event.ts.slice(0, 10) + '.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
}

export function saveHistory(directory, session, events) {
  const dir = join(directory, 'history');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = createHash('sha256').update(session).digest('hex');
  const dest = join(dir, key + '.jsonl');
  const tmp = dest + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, events.map(e => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 });
  renameSync(tmp, dest);
}

export function readLogs(directory) {
  const warnings = [];
  function readDir(name) {
    let files;
    try { files = readdirSync(join(directory, name)).filter(f => f.endsWith('.jsonl')).sort(); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const result = [];
    for (const file of files) {
      const lines = readFileSync(join(directory, name, file), 'utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line);
          if (!validTime(e.ts) || !safeId(e.session) || !eventNames.has(e.event)) throw Error();
          result.push(e);
        } catch { warnings.push('Skipped malformed event in ' + name + ' log.'); }
      }
    }
    return result;
  }
  const live = readDir('live');
  const liveSessions = new Set(live.map(e => e.session));
  const storedHistory = readDir('history');
  const hints = new Map();
  const turnHints = new Map();
  for (const e of storedHistory) if (e.branch && !hints.has(e.session)) hints.set(e.session, e);
  for (const e of storedHistory) if (e.turn && e.event === 'UserPromptSubmit' && e.references?.length)
    turnHints.set(JSON.stringify([e.session, e.turn]), e.references);
  // Enrich legacy live records with session-start branch evidence without adding
  // historical time slices or overwriting live records.
  for (const e of live) {
    const refs = e.turn && turnHints.get(JSON.stringify([e.session, e.turn]));
    if (refs && !Object.hasOwn(e, 'references')) e.references = refs;
    const hint = hints.get(e.session);
    if (hint && !Object.hasOwn(e, 'branch')) {
      e.branch = hint.branch;
      e.branchSource = 'backfill-session-start';
      if (!e.ticket && hint.ticket) e.ticket = hint.ticket;
    }
  }
  const history = storedHistory.filter(e => !liveSessions.has(e.session));
  return { events: [...live, ...history], warnings: [...new Set(warnings)] };
}
