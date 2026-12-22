import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeLiveEvents, appendLive, readLogs } from '../lib/events.mjs';
import { validateConfig } from '../lib/config.mjs';
import { buildReport } from '../lib/report.mjs';

test('live events use the shared contract and never retain prompt text', t => {
  const dir = mkdtempSync(join(tmpdir(),'timelog-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const c = validateConfig({timeZone:'UTC'});
  const input = {hook_event_name:'UserPromptSubmit',session_id:'s',turn_id:'t',cwd:dir,prompt:'PRIVATE ABC-123 https://github.com/team/repo/pull/42'};
  const [e] = makeLiveEvents(input,c,new Date('2026-01-05T12:00:00Z'));
  assert.equal(e.schema,'timelog.event/1'); assert.equal(e.event,'input'); assert.equal(e.actor,'human');
  assert.equal(e.ticket,'ABC-123'); assert.equal(e.references.length,2);
  assert.doesNotMatch(JSON.stringify(e),/PRIVATE|https/);
  appendLive(dir,e); assert.equal(readLogs(dir).events.length,1);
  const stop = makeLiveEvents({...input,hook_event_name:'Interrupt'},c,new Date('2026-01-05T12:01:00Z'));
  assert.deepEqual(stop.map(x=>x.event),['agent_end','input']);
  assert.equal(stop[1].input_type,'interruption');
  assert.equal(makeLiveEvents({...input,source:'scheduled'},c)[0].actor,'automated');
  assert.deepEqual(makeLiveEvents(input,{...c,enabled:false}),[]);
});

test('shared report unions overlapping agents and human windows', () => {
  const e = (session,ts,event,actor)=>({schema:'timelog.event/1',tool:'codex',session,ts:'2026-01-05T12:'+ts+'Z',
    event,actor,repository:'app',source:'history',quality:'observed'});
  const events = [e('a','00:00','input','human'),e('a','05:00','agent_end','agent'),
    e('b','02:00','input','human'),e('b','07:00','agent_end','agent')];
  const r=buildReport(events,validateConfig({timeZone:'UTC'}));
  assert.equal(r.totals.agent_s,420);
  assert.equal(r.totals.window_s,120);
  assert.equal(r.totals.elapsed_s,420);
  assert.equal(r.totals.inputs,2);
});

test('configuration and date boundaries', async () => {
  const { dayKey, shiftDay, periodRange, validDay } = await import('../lib/report.mjs');
  assert.equal(validateConfig().breakThresholdSeconds,900);
  assert.throws(()=>validateConfig({breakThresholdSeconds:0}));
  assert.throws(()=>validateConfig({timeZone:'bad/zone'}));
  assert.throws(()=>validateConfig({logDirs:['relative']}));
  assert.equal(validDay('2026-02-30'),false);
  assert.equal(shiftDay('2026-03-01',-1),'2026-02-28');
  assert.equal(dayKey('2026-01-06T05:59:00Z','America/Chicago'),'2026-01-05');
  assert.deepEqual(periodRange('last-month','UTC',new Date('2026-01-05T12:00Z')),{from:'2025-12-01',to:'2025-12-31'});
});
test('the exact 15-minute gap counts and a longer gap does not',()=>{
  const make=(ts,session)=>({ts,session,event:'input',actor:'human',repository:'app',tool:'codex',source:'history',quality:'observed'});
  const r=buildReport([make('2026-01-05T12:00:00Z','a'),make('2026-01-05T12:15:00Z','a'),
    make('2026-01-05T12:30:01Z','a')],validateConfig({timeZone:'UTC'}));
  assert.equal(r.totals.attention_s,900);
  assert.equal(r.totals.window_s,900);
});
