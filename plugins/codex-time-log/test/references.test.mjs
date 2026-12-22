import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateConfig } from '../lib/config.mjs';
import { extractReferences, referenceLabel } from '../lib/references.mjs';
import { makeLiveEvent, appendLive, readLogs } from '../lib/events.mjs';
import { backfill, parseRollout } from '../lib/history.mjs';
import { buildReport } from '../lib/report.mjs';

const config = validateConfig({ timeZone: 'UTC' });
test('extracts bounded identifiers without retaining URLs or surrounding text', () => {
  const refs = extractReferences('private https://github.com/team/repo/pull/42?token=secret ABC-123 AB#77 https://linear.app/team/issue/ENG-9/title', 'test');
  assert.deepEqual(refs.map(r => referenceLabel(r, config)).sort(), ['ABC-123', 'AB#77', 'ENG-9', 'PR team/repo#42'].sort());
  assert.doesNotMatch(JSON.stringify(refs), /private|secret|https|token/);
  assert.equal(referenceLabel(refs[0], validateConfig({ exportReferenceRepositories: { 'team/repo': 'Client' } })), 'PR Client#42');
  assert.equal(referenceLabel({ type: 'ticket', id: 'private text' }, config), null);
  assert.deepEqual(extractReferences('PR #42 https://github.com/team/repo/pull/42', 'test').map(r => referenceLabel(r, config)), ['PR team/repo#42']);
});
test('historical references stay on their turn, are cached idempotently, and never copy text', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'timelog-refs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home'), sessions = join(home, 'sessions'), c = { ...config, directory: join(dir, 'logs') };
  mkdirSync(sessions, { recursive: true });
  const at = n => '2026-01-05T12:0' + n + ':00Z';
  const records = [
    { timestamp: at(0), type: 'session_meta', payload: { id: 's', cwd: dir } },
    { timestamp: at(1), type: 'event_msg', payload: { type: 'task_started', turn_id: 'a' } },
    { timestamp: at(1), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'PRIVATE ABC-123 and XYZ-9' }] } },
    { timestamp: at(2), type: 'event_msg', payload: { type: 'task_complete', turn_id: 'a' } },
    { timestamp: at(3), type: 'event_msg', payload: { type: 'task_started', turn_id: 'b' } },
    { timestamp: at(3), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'input_text', text: 'BAD-12' }] } },
    { timestamp: at(4), type: 'event_msg', payload: { type: 'task_complete', turn_id: 'b' } }
  ];
  const file = join(sessions, 'rollout-test.jsonl');
  writeFileSync(file, records.map(JSON.stringify).join('\n'));
  const parsed = await parseRollout(file, c);
  assert.equal(parsed[1].references.length, 2);
  assert.equal(parsed[2].references.length, 2);
  assert.equal(parsed[3].references.length, 0);
  assert.doesNotMatch(JSON.stringify(parsed), /PRIVATE|BAD-12/);
  const disabled = await parseRollout(file, validateConfig({ privacy: { historicalReferenceDetection: false } }));
  assert.ok(disabled.every(e => !e.references.length));
  await backfill(c, { home, commit: true });
  await backfill(c, { home, commit: true });
  assert.equal(readdirSync(join(c.directory, 'history')).length, 1);
  const cached = readFileSync(join(c.directory, 'history', readdirSync(join(c.directory, 'history'))[0]), 'utf8');
  assert.doesNotMatch(cached, /PRIVATE/);
  const report = buildReport(readLogs(c.directory).events, c, { group: 'project-reference' });
  assert.equal(report.rows.find(r => r.reference === '(multiple candidates)').estimatedSeconds, 120);
  assert.equal(report.totals.sessionSumEstimatedSeconds, 240);
  assert.equal(report.rows.reduce((n, r) => n + r.estimatedSeconds, 0), 240);
  appendLive(c.directory, { ts: at(1), event: 'UserPromptSubmit', session: 's', turn: 'a', project: 'P', source: 'live' });
  appendLive(c.directory, { ts: at(2), event: 'Stop', session: 's', turn: 'a', project: 'P', source: 'live' });
  await backfill(c, { home, commit: true, liveSessions: new Set(['s']) });
  const live = readLogs(c.directory).events;
  assert.equal(live.length, 2);
  assert.ok(live.every(e => e.references.length === 2));
  assert.equal(buildReport(live, c, { group: 'reference' }).totals.sessionSumEstimatedSeconds, 60);
});
test('live prompt extraction respects privacy and propagates to the matching stop', () => {
  const input = { hook_event_name: 'UserPromptSubmit', session_id: 's', turn_id: 't', cwd: tmpdir(), prompt: 'PRIVATE ABC-123' };
  const start = makeLiveEvent(input, config, new Date('2026-01-05T12:00:00Z'));
  assert.equal(start.references[0].id, 'ABC-123');
  assert.doesNotMatch(JSON.stringify(start), /PRIVATE/);
  const off = makeLiveEvent(input, validateConfig({ privacy: { referenceDetection: false } }));
  assert.equal(off.references, undefined);
  const stop = { ...start, ts: '2026-01-05T12:01:00Z', event: 'Stop', references: undefined };
  const report = buildReport([start, stop], config, { group: 'reference' });
  assert.equal(report.rows.find(r => r.reference === 'ABC-123').estimatedSeconds, 60);
});
