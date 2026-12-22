import test from 'node:test';
import assert from 'node:assert/strict';
import { completedPeriod } from '../bin/deposit-timesheet.mjs';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('deposits select completed calendar periods in the configured zone', () => {
  const now = new Date('2026-12-22T15:00:00Z');
  assert.deepEqual(completedPeriod('weekly', 'America/Chicago', now), { from: '2026-12-14', to: '2026-12-20' });
  assert.deepEqual(completedPeriod('monthly', 'America/Chicago', now), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(completedPeriod('monthly', 'America/Chicago', new Date('2027-01-01T02:00:00Z')),
    { from: '2026-11-01', to: '2026-11-30' });
  assert.throws(() => completedPeriod('daily', 'UTC', now));
});
test('empty shared logs cannot produce a scheduled deposit', t => {
  const root=mkdtempSync(join(tmpdir(),'deposit-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const destination=join(root,'out');
  const script=fileURLToPath(new URL('../bin/deposit-timesheet.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[script,'--cadence','weekly','--destination',destination],
    {encoding:'utf8',env:{...process.env,CODEX_TIMELOG_DIR:join(root,'logs')}});
  assert.equal(result.status,1);
  assert.match(result.stderr,/No shared events/);
  assert.equal(existsSync(destination),false);
});
