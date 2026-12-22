import { createReadStream, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { codexHome, detectContext, branchTicket, safeBranch } from './config.mjs';
import { safeId, validTime, saveHistory } from './events.mjs';
import { dayKey } from './report.mjs';
import { extractReferences, mergeReferences } from './references.mjs';

export function findRollouts(home = codexHome()) {
  const files = [];
  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) walk(path);
      else if (item.isFile() && /^rollout-.*\.jsonl$/.test(item.name)) files.push(path);
    }
  }
  walk(join(home, 'sessions'));
  walk(join(home, 'archived_sessions'));
  return files.sort();
}

// Codex rollout JSONL is not a stable API. Read only selected metadata fields.
export async function parseRollout(file, config) {
  let session = null, cwd = null, ticket = null, branch = null, model = null, context = null, excluded = false, active = null;
  const events = [];
  const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  function add(event, ts, turn = null) {
    if (!session || !context || !validTime(ts)) return;
    const entry = { ts: new Date(ts).toISOString(), event, session, ...context, ticket, branch,
      branchSource: branch ? 'backfill-session-start' : null, model,
      turn: safeId(turn) ? turn : null, source: 'backfill', quality: 'inferred', references: [] };
    events.push(entry);
    return entry;
  }
  for await (const line of lines) {
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const p = record.payload;
    if (!p || typeof p !== 'object') continue;
    if (record.type === 'session_meta') {
      if (session) continue;
      if (p.thread_source === 'subagent' || (typeof p.source === 'object' && p.source?.subagent)) { excluded = true; continue; }
      const id = p.id || p.session_id;
      if (!safeId(id) || typeof p.cwd !== 'string' || !p.cwd) continue;
      session = id; cwd = p.cwd;
      context = detectContext(cwd, config, { historical: true });
      branch = config.privacy.storeBranch ? safeBranch(p.git?.branch) : null;
      ticket = branchTicket(p.git?.branch, config);
      add('SessionStart', record.timestamp || p.timestamp);
    } else if (session && !excluded && record.type === 'response_item' && p.type === 'message' && p.role === 'user' &&
        active && config.privacy.referenceDetection && config.privacy.historicalReferenceDetection && Array.isArray(p.content)) {
      for (const part of p.content) {
        if (part?.type !== 'input_text' || typeof part.text !== 'string' || part.text.trimStart().startsWith('<')) continue;
        active.references = mergeReferences(active.references, extractReferences(part.text, 'historical-user'));
      }
    } else if (session && !excluded && record.type === 'turn_context') {
      if (typeof p.cwd === 'string' && p.cwd) {
        cwd = p.cwd;
        context = detectContext(cwd, config, { historical: true });
      }
      model = typeof p.model === 'string' && /^[a-zA-Z0-9._:-]{1,100}$/.test(p.model) ? p.model : null;
      const start = events.findLast(e => e.event === 'UserPromptSubmit' && e.turn === p.turn_id);
      if (start) {
        start.model = model;
        start.project = context.project;
      }
    } else if (session && !excluded && record.type === 'event_msg') {
      if (p.type === 'task_started') active = add('UserPromptSubmit', record.timestamp, p.turn_id);
      if (p.type === 'task_complete' || p.type === 'turn_aborted') {
        const end = add(p.type === 'task_complete' ? 'Stop' : 'Interrupt', record.timestamp, p.turn_id);
        if (end && active && end.turn && end.turn === active.turn) end.references = active.references;
        active = null;
      }
    }
  }
  return excluded ? [] : events;
}

export async function backfill(config, { from, to, commit = false, liveSessions = new Set(), home } = {}) {
  const result = { files: 0, eligibleSessions: 0, skippedLive: 0, enrichedLive: 0, imported: 0, events: 0, unreadable: 0 };
  const seen = new Set();
  for (const file of findRollouts(home)) {
    result.files++;
    let events;
    try { events = await parseRollout(file, config); } catch { result.unreadable++; continue; }
    if (!events.length) continue;
    const session = events[0].session;
    if (seen.has(session)) continue;
    seen.add(session);
    if (!events.some(e => { const d = dayKey(e.ts, config.timeZone); return (!from || d >= from) && (!to || d <= to); })) continue;
    if (liveSessions.has(session)) {
      result.skippedLive++;
      // Retain metadata separately. Reports continue to use live events only.
      if (events.some(e => e.branch || e.references?.length)) {
        result.enrichedLive++;
        if (commit) saveHistory(config.directory, session, events);
      }
      continue;
    }
    result.eligibleSessions++; result.events += events.length;
    if (commit) { saveHistory(config.directory, session, events); result.imported++; }
  }
  return result;
}

// Read-only inventory using the same parser and eligibility rules as backfill.
export async function discoverHistory(config, { home, liveSessions = new Set(), importedSessions = new Set() } = {}) {
  const files = findRollouts(home);
  const result = { files: files.length, usableSessions: 0, importableSessions: 0, liveSessions: 0, alreadyImported: 0,
    sessionsWithTickets: 0, sessionsWithBranches: 0, sessionsWithReferences: 0, unsupported: 0, unreadable: 0, earliest: null, latest: null,
    earliestImportable: null, latestImportable: null };
  const seen = new Set();
  for (const file of files) {
    let events;
    try { events = await parseRollout(file, config); }
    catch { result.unreadable++; continue; }
    if (!events.length) { result.unsupported++; continue; }
    const session = events[0].session;
    if (seen.has(session)) continue;
    seen.add(session);
    result.usableSessions++;
    const live = liveSessions.has(session);
    if (live) result.liveSessions++;
    else {
      result.importableSessions++;
      if (importedSessions.has(session)) result.alreadyImported++;
    }
    if (events.some(e => e.ticket)) result.sessionsWithTickets++;
    if (events.some(e => e.branch)) result.sessionsWithBranches++;
    if (events.some(e => e.references?.length)) result.sessionsWithReferences++;
    for (const e of events) {
      const day = dayKey(e.ts, config.timeZone);
      if (!result.earliest || day < result.earliest) result.earliest = day;
      if (!result.latest || day > result.latest) result.latest = day;
      if (!live) {
        if (!result.earliestImportable || day < result.earliestImportable) result.earliestImportable = day;
        if (!result.latestImportable || day > result.latestImportable) result.latestImportable = day;
      }
    }
  }
  return result;
}
