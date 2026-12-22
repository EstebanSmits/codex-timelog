import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { validateConfig } from '../lib/config.mjs';
import { makeLiveEvent, eventNames } from '../lib/events.mjs';
import { buildReport } from '../lib/report.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const eventSchema = JSON.parse(read('../docs/event.schema.json'));
const reportSchema = JSON.parse(read('../docs/report.schema.json'));
const required = (value, schema) => {
  for (const key of schema.required) assert.ok(Object.hasOwn(value, key), 'Missing ' + key);
};

test('documented event contract covers live output and the guide example', () => {
  assert.deepEqual([...eventNames].sort(), [...eventSchema.properties.event.enum].sort());
  const config = validateConfig();
  const live = makeLiveEvent({ hook_event_name: 'UserPromptSubmit', session_id: 's', turn_id: 't',
    cwd: tmpdir(), prompt: 'ABC-123 https://github.com/team/repo/pull/42' }, config);
  const example = JSON.parse(read('../docs/CONCEPTS.md').match(/```json\r?\n([\s\S]*?)\r?\n```/)[1]);
  for (const e of [live, example]) {
    required(e, eventSchema);
    for (const key of ['event', 'source', 'quality']) assert.ok(eventSchema.properties[key].enum.includes(e[key]));
    for (const ref of e.references) {
      required(ref, eventSchema.$defs.reference);
      assert.ok(eventSchema.$defs.reference.properties.type.enum.includes(ref.type));
      assert.ok(eventSchema.$defs.reference.properties.source.enum.includes(ref.source));
    }
  }
});

test('documented report groups and required fields cover generated JSON', () => {
  const config = validateConfig({ timeZone: 'UTC' });
  const events = [
    { ts: '2026-01-05T12:00:00Z', event: 'UserPromptSubmit', session: 's', turn: 't',
      project: 'Demo', source: 'live', quality: 'observed', references: [{ type: 'ticket', id: 'ABC-123', source: 'live-user' }] },
    { ts: '2026-01-05T12:01:00Z', event: 'Stop', session: 's', turn: 't', project: 'Demo', source: 'live', quality: 'observed' }
  ];
  for (const group of reportSchema.properties.group.enum) {
    const report = buildReport(events, config, { group });
    required(report, reportSchema);
    required(report.range, reportSchema.properties.range);
    required(report.totals, reportSchema.properties.totals);
    for (const row of report.rows) required(row, reportSchema.$defs.row);
    assert.equal(report.totals.sessionSumEstimatedSeconds, 60);
  }
});
