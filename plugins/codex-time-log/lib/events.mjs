import { appendFileSync, mkdirSync, writeFileSync, renameSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SCHEMA, readEvents } from './shared/events.mjs';
import { sharedContext, classifyInput, namedReferences, ticketFromReferences, branchLabel } from './shared-context.mjs';

export const safeId = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
export const validTime = t => typeof t === 'string' && Number.isFinite(Date.parse(t));
export const eventNames = new Set(['SessionStart','UserPromptSubmit','Stop','Interrupt','SessionEnd']);

export function makeLiveEvents(input, config, now = new Date()) {
  if (!config.enabled || !input || !eventNames.has(input.hook_event_name) || !safeId(input.session_id) ||
      typeof input.cwd !== 'string' || !input.cwd || input.cwd.includes('\0')) return [];
  const parent = safeId(input.agent_id) ? input.session_id : null;
  const session = parent ? parent + '.' + input.agent_id : input.session_id;
  const context = sharedContext(input.cwd, config);
  const base = { schema: SCHEMA, ts: now.toISOString(), tool: 'codex', session,
    ...(parent ? { parent_session: parent } : {}),
    ...(safeId(input.turn_id) ? { turn: input.turn_id } : {}),
    ...context, model: typeof input.model === 'string' && /^[\w.:-]{1,100}$/.test(input.model) ? input.model : null,
    source: 'live', quality: 'observed' };
  const event = (name, actor, extra = {}) => ({ ...base, event: name, actor, ...extra });
  switch (input.hook_event_name) {
    case 'SessionStart': return [event('session_start', 'agent')];
    case 'SessionEnd': return [event('session_end', 'agent')];
    case 'Stop': return [event('agent_end', 'agent')];
    case 'Interrupt': return [event('agent_end', 'agent'), event('input', parent ? 'automated' : 'human', { input_type: 'interruption' })];
    case 'UserPromptSubmit': {
      const classification = parent ? { actor: 'automated', input_type: 'handoff' } :
        classifyInput(input.prompt, config, { provenance: input.source && input.source !== 'user' ? input.source : null });
      const refs = config.privacy.referenceDetection ? namedReferences(input.prompt, config) : [];
      const promptTicket = config.privacy.promptTicketDetection ? ticketFromReferences(refs) : null;
      const branchTicket = branchLabel(context.branch, config);
      return [event('input', classification.actor, { input_type: classification.input_type,
        ...(refs.length ? { references: refs } : {}),
        ticket: promptTicket || branchTicket || null,
        ticket_source: promptTicket ? 'prompt' : branchTicket ? 'branch' : null })];
    }
  }
}

export function appendLive(directory, event) {
  const dir = join(directory, 'live');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, event.ts.slice(0, 10) + '.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
}

export function saveHistory(directory, session, events) {
  if (!safeId(session)) throw Error('Invalid history session');
  const dir = join(directory, 'history');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dest = join(dir, session + '.jsonl'), tmp = dest + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, events.map(e => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 });
  renameSync(tmp, dest);
}

export function readLogs(directory, extraDirs = []) {
  const dirs = [...new Set([directory, ...extraDirs])];
  const { events, problems } = readEvents(dirs);
  const warnings = [];
  if (problems.lines) warnings.push(problems.lines + ' malformed or incompatible event lines were skipped.');
  if (problems.unreadable) warnings.push(problems.unreadable + ' log folders could not be read.');
  const sources = [];
  for (const dir of dirs) {
    const path = join(dir, 'import.json');
    if (!existsSync(path)) continue;
    try {
      const s = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof s.tool !== 'string' || !['files_found','files_read','files_skipped'].every(k => Number.isInteger(s[k]) && s[k] >= 0)) throw Error();
      sources.push({ tool: s.tool, files_found: s.files_found, files_read: s.files_read, files_skipped: s.files_skipped });
      if (s.files_skipped) warnings.push(s.files_skipped + ' ' + s.tool + ' files could not be read. Their time is missing.');
    } catch { warnings.push('An import.json could not be read. Import coverage is unknown.'); }
  }
  return { events, warnings, sources };
}
