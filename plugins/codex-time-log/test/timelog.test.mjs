import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRollout, backfill, findRollouts } from '../lib/history.mjs';
import { validateConfig } from '../lib/config.mjs';
import { convertLegacyLive } from '../bin/migrate-live.mjs';
import { readLogs } from '../lib/events.mjs';
import { summarizeHooks } from '../lib/hook-status.mjs';
import { repositoryAt, sharedContext } from '../lib/shared-context.mjs';
import { execFileSync } from 'node:child_process';
import * as zlib from 'node:zlib';

function temp(t){const p=mkdtempSync(join(tmpdir(),'codex-shared-'));t.after(()=>rmSync(p,{recursive:true,force:true}));return p}
test('rollouts include queued inputs, activity and interruption without storing text',async t=>{
  const d=temp(t), home=join(d,'home'), dir=join(home,'sessions');mkdirSync(dir,{recursive:true});
  const at=n=>'2026-01-05T12:'+String(n).padStart(2,'0')+':00Z';
  const msg=(id,text)=>({type:'message',role:'user',id,content:[{type:'input_text',text}],
    internal_chat_message_metadata_passthrough:{turn_id:'t',content_item_kinds:['user.text'],content_item_metadata:[{provenance:{type:'user'}}]}});
  const r=[
    {timestamp:at(0),type:'session_meta',payload:{id:'s',cwd:d,git:{branch:'old/ABC-123'}}},
    {timestamp:at(1),type:'event_msg',payload:{type:'task_started',turn_id:'t'}},
    {timestamp:at(1),type:'response_item',payload:msg('m1','PRIVATE ABC-123')},
    {timestamp:at(2),type:'response_item',payload:msg('m2','another message')},
    {timestamp:at(3),type:'response_item',payload:{type:'reasoning',id:'r1'}},
    {timestamp:at(7),type:'event_msg',payload:{type:'item_completed',item:{type:'CommandExecution',id:'a'}}},
    {timestamp:at(8),type:'event_msg',payload:{type:'turn_aborted',turn_id:'t'}}
  ];
  const file=join(dir,'rollout-test.jsonl');writeFileSync(file,r.map(JSON.stringify).join('\n'));
  const c={...validateConfig({timeZone:'UTC'}),directory:join(d,'out')};
  const events=await parseRollout(file,c);
  assert.equal(events.filter(e=>e.event==='input'&&e.actor==='human').length,3);
  assert.ok(events.filter(e=>e.event==='agent_activity').length>2);
  const end=events.findIndex(e=>e.event==='agent_end');assert.equal(events[end+1].input_type,'interruption');
  assert.ok(events.every(e=>e.schema==='timelog.event/1'&&e.id.startsWith('codex:')));
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE|another message/);
  assert.equal(events[0].branch,'old/ABC-123');
  assert.equal(findRollouts(home).length,1);
  const result=await backfill(c,{home,commit:true});assert.equal(result.files_read,1);assert.equal(result.files_skipped,0);
  assert.equal(readLogs(c.directory).sources[0].files_read,1);
  await backfill(c,{home,commit:true});assert.equal(readLogs(c.directory).events.length,events.length);
});
test('unreadable compressed sessions are enumerated and reported',async t=>{
  const d=temp(t),home=join(d,'home'),dir=join(home,'sessions');mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'rollout-bad.jsonl.zst'),'not zstd');
  const c={...validateConfig(),directory:join(d,'out')};
  const r=await backfill(c,{home,commit:true});assert.equal(r.files_skipped,1);assert.equal(r.skipped.length,1);
  assert.ok(readLogs(c.directory).warnings.some(w=>w.includes('could not be read')));
});
test('zstd and plain rollouts produce the same stable events', {skip: typeof zlib.zstdCompressSync !== 'function'}, async t=>{
  const d=temp(t), plain=join(d,'rollout-a.jsonl'), compressed=plain+'.zst';
  const data=[
    {timestamp:'2026-01-05T12:00:00Z',type:'session_meta',payload:{id:'s',cwd:d}},
    {timestamp:'2026-01-05T12:01:00Z',type:'event_msg',payload:{type:'task_started',turn_id:'t'}},
    {timestamp:'2026-01-05T12:02:00Z',type:'response_item',payload:{type:'message',role:'user',id:'m',
      content:[{type:'input_text',text:'ABC-123'}]}},
    {timestamp:'2026-01-05T12:03:00Z',type:'event_msg',payload:{type:'task_complete',turn_id:'t'}}
  ].map(JSON.stringify).join('\n');
  writeFileSync(plain,data);writeFileSync(compressed,zlib.zstdCompressSync(Buffer.from(data)));
  const c=validateConfig();
  assert.deepEqual(await parseRollout(compressed,c),await parseRollout(plain,c));
});
test('legacy conversion is read-only and marks unknown prompts conservatively',t=>{
  const d=temp(t);mkdirSync(join(d,'live'));const file=join(d,'live','2026-01-05.jsonl');
  const raw=JSON.stringify({ts:'2026-01-05T12:00:00Z',event:'UserPromptSubmit',session:'s',project:'app',source:'live'})+'\n';
  writeFileSync(file,raw);const r=convertLegacyLive(d);
  assert.equal(r.files[0].events[0].actor,'automated');assert.equal(r.files[0].events[0].schema,'timelog.event/1');
  assert.equal(readFileSync(file,'utf8'),raw);
});
test('hook status distinguishes trust and disabled state',()=>{
  const hooks=['sessionStart','userPromptSubmit','stop','interrupt','sessionEnd'].map(eventName=>({pluginId:'codex-time-log@local',eventName,enabled:true,trustStatus:'trusted'}));
  assert.equal(summarizeHooks(hooks).state,'ready');
  assert.equal(summarizeHooks(hooks.map(h=>({...h,trustStatus:'untrusted'}))).state,'needs-trust');
});
test('worktrees resolve to the main repository without using the current branch for history',t=>{
  const d=temp(t), repo=join(d,'main-repo'), work=join(d,'v2-redesign');
  mkdirSync(repo);
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe',encoding:'utf8'});
  git('init','-b','main');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','initial');
  git('worktree','add','-b','v2-redesign',work);
  assert.equal(repositoryAt(work),'main-repo');
  const c=validateConfig();
  assert.equal(sharedContext(work,c).branch,'v2-redesign');
  assert.equal(sharedContext(work,c,{historical:true,recordedBranch:'old-branch',homeRepository:'main-repo'}).branch,'old-branch');
  assert.equal(sharedContext(work,c,{historical:true,recordedBranch:'old-branch',homeRepository:'other'}).branch,null);
});
