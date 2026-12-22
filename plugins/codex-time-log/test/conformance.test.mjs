import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readLogs } from '../lib/events.mjs';
import { buildReport } from '../lib/report.mjs';
import { validateConfig } from '../lib/config.mjs';

const at = path => fileURLToPath(new URL('../conformance/' + path, import.meta.url));
test('shared conformance totals, rows and sensitivity match exactly', () => {
  const want = JSON.parse(readFileSync(at('expected.json'), 'utf8')), s = want.settings;
  const logs = readLogs(at('logs/codex'), [at('logs/claude-code')]);
  assert.deepEqual(logs.warnings, []);
  const got = buildReport(logs.events, validateConfig({ timeZone: s.time_zone, breakThresholdSeconds: s.gap_limit_seconds }), {
    from: s.from, to: s.to, groups: new Map(Object.entries(s.groups)), warnings: logs.warnings
  });
  assert.deepEqual(got.totals, want.totals);
  assert.deepEqual(got.tools, want.tools);
  assert.deepEqual(got.rows, want.rows);
  for (const value of want.sensitivity)
    assert.deepEqual(got.sensitivity.find(x => x.gap_limit_seconds === value.gap_limit_seconds), value);
  assert.ok(got.warnings.some(w => /silent stretches/.test(w)));
  assert.ok(got.warnings.some(w => /more than one ticket/.test(w)));
});
