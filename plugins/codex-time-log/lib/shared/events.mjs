// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// Reads and writes timelog.event/1 records.
//
//   live/<UTC date>.jsonl      from hooks
//   history/<session>.jsonl    from transcripts

import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const SCHEMA = 'timelog.event/1';
const EVENTS = new Set([
  'session_start',
  'input',
  'agent_activity',
  'agent_end',
  'session_end',
]);
const PRIVATE = { mode: 0o600 };

// Clock slack between a hook and the transcript.
const SLACK_MS = 5000;

function stripNulls(obj) {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v != null)
  );
}

const toLine = (e) =>
  JSON.stringify(stripNulls({ schema: SCHEMA, ...e })) +
  '\n';

function appendLive(dir, event) {
  const live = join(dir, 'live');
  mkdirSync(live, { recursive: true });
  appendFileSync(
    join(live, `${event.ts.slice(0, 10)}.jsonl`),
    toLine(event),
    PRIVATE
  );
}

function writeHistory(dir, session, events) {
  const history = join(dir, 'history');
  mkdirSync(history, { recursive: true });
  const file = join(history, `${session}.jsonl`);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, events.map(toLine).join(''), PRIVATE);
  renameSync(tmp, file);
}

function readFolder(dir, problems) {
  let files;
  try {
    files = readdirSync(dir);
  } catch (err) {
    if (err.code !== 'ENOENT') problems.unreadable++;
    return [];
  }
  const events = [];
  for (const f of files) {
    if (!f.endsWith('.jsonl')) continue;
    const raw = readFileSync(join(dir, f), 'utf8');
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try {
        const e = JSON.parse(line);
        e.t = Date.parse(e.ts);
        if (
          e.schema !== SCHEMA ||
          !EVENTS.has(e.event) ||
          !e.session ||
          !Number.isFinite(e.t)
        ) {
          throw new Error('not a timelog event');
        }
        events.push(e);
      } catch {
        problems.lines++;
      }
    }
  }
  return events;
}

// Transcripts hold more detail than hooks, so history
// wins for the period it covers. Live events outside
// that period are kept: the session was resumed after
// the import, or its transcript is gone.
function mergeSources(history, live) {
  const span = new Map();
  for (const e of history) {
    const s = span.get(e.session);
    if (!s) span.set(e.session, [e.t, e.t]);
    else {
      s[0] = Math.min(s[0], e.t);
      s[1] = Math.max(s[1], e.t);
    }
  }
  const extra = live.filter((e) => {
    const s = span.get(e.session);
    return (
      !s || e.t < s[0] - SLACK_MS || e.t > s[1] + SLACK_MS
    );
  });
  // A forked session starts with a copy of the other
  // one's events. Copies count once, but stay, so that
  // both sessions keep their order of events.
  const ids = new Set();
  return [...history, ...extra]
    .map((e) => {
      if (!e.id) return e;
      if (ids.has(e.id)) return { ...e, copy: true };
      ids.add(e.id);
      return e;
    })
    .sort((a, b) => a.t - b.t);
}

function readEvents(dirs) {
  const problems = { lines: 0, unreadable: 0 };
  const history = [];
  const live = [];
  for (const d of dirs) {
    for (const e of readFolder(join(d, 'history'), problems)) {
      history.push(e);
    }
    for (const e of readFolder(join(d, 'live'), problems)) {
      live.push(e);
    }
  }
  return { events: mergeSources(history, live), problems };
}

export {
  SCHEMA,
  appendLive,
  mergeSources,
  readEvents,
  stripNulls,
  writeHistory,
};
