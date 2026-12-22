import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateConfig, matchTicket, projectFromPath, branchTicket, safeBranch } from '../lib/config.mjs';
import { makeLiveEvent, appendLive, readLogs } from '../lib/events.mjs';
import { backfill, parseRollout, discoverHistory } from '../lib/history.mjs';
import { buildReport, splitDays, periodRange, renderReport, unionMs, validDay } from '../lib/report.mjs';
import { summarizeHooks, probeHooks } from '../lib/hook-status.mjs';

const cfg = validateConfig({ timeZone: 'America/Chicago' });
const event = (time, name, session = 's1', project = 'Alpha', ticket = 'ABC-123', turn = null) =>
  ({ ts: '2026-01-05T' + time + 'Z', event: name, session, project, ticket, turn, model: 'test-model', source: 'live' });
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'timelog-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('configuration, mapping boundaries and ticket extraction', () => {
  assert.equal(matchTicket('fix ABC-123 now', cfg), 'ABC-123');
  assert.equal(matchTicket('secret text', cfg), null);
  assert.equal(branchTicket('feature/ABC-123-login', cfg), 'ABC-123');
  assert.equal(branchTicket('issue/456', cfg), '#456');
  assert.equal(branchTicket('gh-789', cfg), '#789');
  assert.equal(branchTicket('feature/reporting', cfg), null);
  assert.equal(safeBranch('bad\nbranch'), null);
  assert.equal(matchTicket('secret text', validateConfig({ ticketPatterns: ['(secret text)'] })), null);
  assert.throws(() => validateConfig({ breakThresholdSeconds: 0 }));
  assert.throws(() => validateConfig({ timeZone: 'bad/zone' }));
  assert.throws(() => validateConfig({ ticketPatterns: ['(a+)+'] }));
  const dir = join(tmpdir(), 'alpha');
  const c = validateConfig({ projectMappings: [{ path: dir, project: 'Mapped' }] });
  assert.equal(projectFromPath(join(dir, 'child'), null, c), 'Mapped');
  assert.equal(projectFromPath(join(tmpdir(), 'alphabet'), null, c), 'alphabet');
  assert.equal(projectFromPath(dir, join(tmpdir(), 'root'), cfg), 'root');
  assert.equal(projectFromPath(dir, null, validateConfig({ projectPattern: '([^/\\\\]+)$' })), 'alpha');
});
test('branch grouping, filtering and export aliases', () => {
  const events = [
    { ...event('12:00:00', 'SessionStart'), branch: 'feature/reporting' },
    { ...event('12:01:00', 'Stop'), branch: 'issue/456', ticket: '#456' },
    { ...event('12:03:00', 'SessionEnd'), branch: 'issue/456', ticket: '#456' }
  ];
  const r = buildReport(events, validateConfig({ exportBranches: { 'feature/reporting': 'Branch A' } }),
    { group: 'project-branch' });
  assert.equal(r.rows.find(x => x.branch === 'Branch A').estimatedSeconds, 60);
  assert.equal(r.rows.find(x => x.branch === 'issue/456').estimatedSeconds, 120);
  assert.equal(buildReport(events, cfg, { group: 'branch', branch: 'issue/456' }).totals.sessionSumEstimatedSeconds, 120);
});
test('backfill enriches legacy live records with branch evidence without adding time', async t => {
  const dir = temp(t), home = join(dir, 'home');
  mkdirSync(join(home, 'sessions'), { recursive: true });
  writeFileSync(join(home, 'sessions', 'rollout-branch.jsonl'), [
    { timestamp: '2026-01-05T12:00:00Z', type: 'session_meta',
      payload: { id: 'legacy', cwd: dir, git: { branch: 'issue/456' } } },
    { timestamp: '2026-01-05T12:01:00Z', type: 'event_msg', payload: { type: 'task_started', turn_id: 't' } }
  ].map(JSON.stringify).join('\n'));
  const c = { ...cfg, directory: join(dir, 'logs') };
  appendLive(c.directory, { ...event('12:00:00', 'SessionStart', 'legacy'), ticket: null });
  appendLive(c.directory, { ...event('12:02:00', 'SessionEnd', 'legacy'), ticket: null });
  const before = readLogs(c.directory).events;
  const preview = await backfill(c, { home, liveSessions: new Set(['legacy']) });
  assert.equal(preview.enrichedLive, 1);
  assert.equal(readLogs(c.directory).events[0].branch, undefined);
  await backfill(c, { home, commit: true, liveSessions: new Set(['legacy']) });
  const after = readLogs(c.directory).events;
  assert.equal(after.length, before.length);
  assert.ok(after.every(e => e.source === 'live' && e.branch === 'issue/456' && e.ticket === '#456'));
  const r = buildReport(after, c, { group: 'project-branch' });
  assert.equal(r.totals.sessionSumEstimatedSeconds, 120);
  assert.ok(r.rows[0].quality.includes('branch-from-session-start'));
  assert.equal(JSON.parse(readFileSync(join(c.directory, 'live', '2026-01-05.jsonl'), 'utf8').split('\n')[0]).branch, undefined);
});
test('live events discard content, respect disable, and record only metadata', t => {
  const dir = temp(t);
  const input = { hook_event_name: 'UserPromptSubmit', session_id: 's1', turn_id: 't1', cwd: dir,
    prompt: 'PRIVATE SECRET ABC-123', tool_response: 'PRIVATE OUTPUT', model: 'test-model' };
  const e = makeLiveEvent(input, cfg, new Date('2026-01-05T12:00:00Z'));
  assert.equal(e.ticket, 'ABC-123');
  assert.equal(e.repositoryRoot, undefined);
  assert.doesNotMatch(JSON.stringify(e), /PRIVATE|prompt|tool_response/);
  appendLive(dir, e);
  assert.equal(readLogs(dir).events.length, 1);
  assert.equal(makeLiveEvent(input, { ...cfg, enabled: false }), null);
  assert.equal(makeLiveEvent({ ...input, session_id: '../bad' }, cfg), null);
  assert.equal(makeLiveEvent(input, validateConfig({ privacy: { promptTicketDetection: false } })).ticket, null);
});
test('event slices, breaks, project changes, overlap and turn windows', () => {
  const events = [
    event('12:00:00', 'SessionStart'), event('12:01:00', 'UserPromptSubmit', 's1', 'Alpha', 'ABC-123', 't1'),
    event('12:05:00', 'Stop', 's1', 'Beta', null, 't1'),
    event('12:10:00', 'SessionEnd', 's1', 'Beta', null),
    event('12:03:00', 'UserPromptSubmit', 's2', 'Gamma', null, 't2'),
    event('12:07:00', 'Stop', 's2', 'Gamma', null, 't2')
  ];
  const r = buildReport(events, cfg, { group: 'project' });
  assert.equal(r.totals.sessionSumEstimatedSeconds, 840);
  assert.equal(r.totals.unionEstimatedSeconds, 600);
  assert.equal(r.totals.observedTurnUnionSeconds, 360);
  assert.equal(r.totals.boundedSessionUnionSeconds, 600);
  assert.equal(r.rows.find(x => x.project === 'Beta').estimatedSeconds, 300);
  const filtered = buildReport(events, cfg, { project: 'Alpha', ticket: 'ABC-123' });
  assert.equal(filtered.totals.sessionSumEstimatedSeconds, 300);
  const broken = buildReport([event('12:00:00', 'SessionStart'), event('12:30:00', 'UserPromptSubmit')], cfg);
  assert.equal(broken.totals.sessionSumEstimatedSeconds, 0);
  assert.match(broken.rows[0].quality.join(), /break-excluded|missing-boundary/);
  assert.equal(buildReport(events, cfg, { uncertain: true }).totals.sessions, 1);
  assert.equal(unionMs([[0, 10], [5, 15], [20, 25]]), 20);
});
test('turn ticket persists to stop and overrides apply before filtering', () => {
  const events = [event('12:00:00', 'UserPromptSubmit', 's', 'Alpha', 'ABC-123', 't'),
    event('12:02:00', 'Stop', 's', 'Alpha', null, 't'), event('12:04:00', 'SessionEnd', 's', 'Alpha', null)];
  assert.equal(buildReport(events, cfg, { ticket: 'ABC-123' }).totals.sessionSumEstimatedSeconds, 240);
  const c = validateConfig({ sessionOverrides: { s: { project: 'Internal', ticket: 'XYZ-2' } } });
  assert.equal(buildReport(events, c, { project: 'Internal', ticket: 'XYZ-2' }).totals.sessionSumEstimatedSeconds, 240);
});
test('local dates, DST, inclusive filtering and invalid timestamps', () => {
  const parts = splitDays(Date.parse('2026-03-08T05:30:00Z'), Date.parse('2026-03-09T06:30:00Z'), cfg.timeZone);
  assert.deepEqual(parts.map(p => [p.date, (p.end - p.start) / 3600000]),
    [['2026-03-07', 0.5], ['2026-03-08', 23], ['2026-03-09', 1.5]]);
  assert.equal(splitDays(Date.parse('2026-11-01T05:00:00Z'), Date.parse('2026-11-02T06:00:00Z'), cfg.timeZone)[0].end -
    Date.parse('2026-11-01T05:00:00Z'), 25 * 3600000);
  assert.deepEqual(periodRange('last-month', cfg.timeZone, new Date('2026-01-05T12:00:00Z')), { from: '2025-12-01', to: '2025-12-31' });
  assert.equal(validDay('2026-02-30'), false);
  const events = [{ ...event('12:00:00', 'SessionStart'), ts: '2026-01-06T05:59:00Z' },
    { ...event('12:00:00', 'SessionEnd'), ts: '2026-01-06T06:01:00Z' }, { session: 'bad', ts: null }];
  assert.equal(buildReport(events, cfg, { from: '2026-01-06', to: '2026-01-06' }).totals.sessionSumEstimatedSeconds, 60);
});
test('exports escape labels, preserve totals and handle empty logs', () => {
  const events = [event('12:00:00', 'SessionStart', 's', '=A,"B"'), event('12:01:00', 'SessionEnd', 's', '=A,"B"')];
  const r = buildReport(events, cfg, { group: 'timesheet' });
  assert.match(renderReport(r, 'csv'), /"'=A,""B"""/);
  assert.match(renderReport(r, 'markdown'), /estimatedSeconds/);
  assert.equal(JSON.parse(renderReport(r, 'json')).totals.sessionSumEstimatedSeconds, 60);
  assert.equal(buildReport([], cfg).totals.unionEstimatedSeconds, 0);
  const safe = validateConfig({ exportNames: { '=A,"B"': 'Alias' } });
  assert.equal(buildReport(events, safe).rows[0].project, 'Alias');
});
test('backfill previews, imports idempotently and preserves live sessions', async t => {
  const dir = temp(t), home = join(dir, 'home'), sessions = join(home, 'sessions');
  mkdirSync(sessions, { recursive: true });
  const records = [
    { timestamp: '2026-01-05T12:00:00Z', type: 'session_meta', payload: { id: 'hist', cwd: dir, git: { branch: 'feature/ABC-123' } } },
    { timestamp: '2026-01-05T12:01:00Z', type: 'event_msg', payload: { type: 'task_started', turn_id: 't' } },
    { timestamp: '2026-01-05T12:01:01Z', type: 'turn_context', payload: { turn_id: 't', cwd: dir, model: 'test-model' } },
    { timestamp: '2026-01-05T12:03:00Z', type: 'event_msg', payload: { type: 'task_complete', turn_id: 't', message: 'PRIVATE' } }
  ];
  const file = join(sessions, 'rollout-test.jsonl');
  writeFileSync(file, records.map(JSON.stringify).join('\n'));
  const parsed = await parseRollout(file, cfg);
  assert.equal(parsed[1].model, 'test-model');
  assert.equal(parsed[1].ticket, 'ABC-123');
  assert.doesNotMatch(JSON.stringify(parsed), /PRIVATE/);
  const inventory = await discoverHistory(cfg, { home, importedSessions: new Set(['hist']) });
  assert.equal(inventory.earliest, '2026-01-05');
  assert.equal(inventory.latest, '2026-01-05');
  assert.equal(inventory.sessionsWithTickets, 1);
  assert.equal(inventory.alreadyImported, 1);
  const liveInventory = await discoverHistory(cfg, { home, liveSessions: new Set(['hist']) });
  assert.equal(liveInventory.importableSessions, 0);
  assert.equal(liveInventory.liveSessions, 1);
  assert.equal(liveInventory.earliestImportable, null);
  const c = { ...cfg, directory: join(dir, 'logs') };
  assert.equal((await backfill(c, { home })).imported, 0);
  assert.equal((await backfill(c, { home, from: '2026-02-01' })).eligibleSessions, 0);
  await backfill(c, { home, commit: true });
  await backfill(c, { home, commit: true });
  assert.equal(readLogs(c.directory).events.length, 3);
  appendLive(c.directory, event('12:10:00', 'SessionStart', 'hist'));
  assert.equal(readLogs(c.directory).events.length, 1);
  assert.equal((await backfill(c, { home, commit: true, liveSessions: new Set(['hist']) })).skippedLive, 1);
  assert.equal(readdirSync(join(c.directory, 'live')).length, 1);
});
test('history discovery handles an empty home without writing', async t => {
  const dir = temp(t);
  const inventory = await discoverHistory(cfg, { home: dir });
  assert.equal(inventory.files, 0);
  assert.equal(inventory.earliest, null);
  assert.equal(inventory.importableSessions, 0);
  assert.deepEqual(readdirSync(dir), []);
});
test('hook failures do not block and CLI rejects invalid input', t => {
  const dir = temp(t);
  const env = { ...process.env, CODEX_TIMELOG_DIR: dir };
  const hook = spawnSync(process.execPath, ['hooks/hook.mjs'], { input: '{bad', encoding: 'utf8', env });
  assert.equal(hook.status, 0);
  assert.match(hook.stderr, /could not record/);
  const cli = spawnSync(process.execPath, ['bin/codex-timelog.mjs', 'report', '--from', '2026-02-30'], { encoding: 'utf8', env });
  assert.equal(cli.status, 1);
  writeFileSync(join(dir, 'config.json'), '{bad');
  const invalid = spawnSync(process.execPath, ['bin/codex-timelog.mjs', 'status'], { encoding: 'utf8', env });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /configuration/);
});
test('malformed log lines warn without discarding valid events', t => {
  const dir = temp(t);
  appendLive(dir, event('12:00:00', 'SessionStart'));
  writeFileSync(join(dir, 'live', 'broken.jsonl'), '{bad\n');
  const logs = readLogs(dir);
  assert.equal(logs.events.length, 1);
  assert.equal(logs.warnings.length, 1);
});
test('resumed sessions exclude closed intervals and missing turn IDs cannot establish observed windows', () => {
  const events = [event('12:00:00', 'SessionStart'), event('12:01:00', 'SessionEnd'),
    event('12:10:00', 'SessionStart'), event('12:11:00', 'UserPromptSubmit'),
    event('12:13:00', 'Stop'), event('12:14:00', 'SessionEnd')];
  const r = buildReport(events, cfg);
  assert.equal(r.totals.sessionSumEstimatedSeconds, 300);
  assert.equal(r.totals.boundedSessionUnionSeconds, 300);
  assert.equal(r.totals.observedTurnUnionSeconds, 0);
  assert.ok(r.rows.every(row => row.quality.includes('missing-turn-id')));
});
test('bundled manifest and hooks reference local resources', () => {
  const manifest = JSON.parse(readFileSync('.codex-plugin/plugin.json', 'utf8'));
  const hooks = JSON.parse(readFileSync('hooks/hooks.json', 'utf8')).hooks;
  assert.equal(manifest.name, 'codex-time-log');
  for (const field of ['composerIcon', 'logo']) {
    const path = manifest.interface[field];
    assert.match(path, /^\.\/assets\//);
    const png = readFileSync(path);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 512);
    assert.equal(png.readUInt32BE(20), 512);
  }
  assert.deepEqual(Object.keys(hooks).sort(), ['Interrupt','SessionEnd','SessionStart','Stop','UserPromptSubmit'].sort());
  assert.match(readFileSync('skills/time-report/SKILL.md', 'utf8'), /^---\r?\nname: time-report\r?\ndescription:/);
  assert.match(readFileSync('skills/time-backfill/SKILL.md', 'utf8'), /^---\r?\nname: time-backfill\r?\ndescription:/);
  for (const groups of Object.values(hooks)) for (const group of groups)
    assert.match(group.hooks[0].commandWindows, /hooks\/hook\.mjs/);
});
test('hook status distinguishes untrusted, disabled, missing and ready hooks', () => {
  const hooks = ['sessionStart','userPromptSubmit','stop','interrupt','sessionEnd'].map(eventName =>
    ({ pluginId: 'codex-time-log@local', eventName, enabled: true, trustStatus: 'trusted' }));
  assert.equal(summarizeHooks(hooks).state, 'ready');
  assert.equal(summarizeHooks(hooks.map(h => ({ ...h, trustStatus: 'untrusted' }))).state, 'needs-trust');
  assert.equal(summarizeHooks([{ ...hooks[0], trustStatus: 'modified' }]).state, 'needs-trust');
  assert.equal(summarizeHooks(hooks.map(h => ({ ...h, enabled: false }))).state, 'disabled');
  assert.equal(summarizeHooks(hooks.slice(1)).state, 'incomplete');
  assert.equal(summarizeHooks([]).state, 'not-found');
});
test('local app-server probe handles responses and startup failures', async () => {
  const script = `
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const m = JSON.parse(line);
      if (m.id === 1) console.log(JSON.stringify({id:1,result:{}}));
      if (m.id === 2) console.log(JSON.stringify({id:2,result:{data:[{hooks:[],errors:[]}]}}));
    });`;
  assert.equal((await probeHooks({ executable: process.execPath, args: ['-e', script] })).state, 'not-found');
  assert.equal((await probeHooks({ executable: 'nonexistent-codex-test-executable', args: [] })).state, 'unavailable');
});
