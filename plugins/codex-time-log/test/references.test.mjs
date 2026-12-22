import test from 'node:test';
import assert from 'node:assert/strict';
import { namedReferences, classifyInput } from '../lib/shared-context.mjs';
import { validateConfig } from '../lib/config.mjs';
const c=validateConfig();
test('reference identifiers conform to the shared event format',()=>{
  const refs=namedReferences('ABC-123 https://github.com/team/repo/pull/42 AB#77',c);
  assert.deepEqual(refs,[{type:'ticket',id:'ABC-123'},{type:'github-pr',id:'42',repository:'team/repo'},{type:'azure-work-item',id:'77'}]);
  assert.doesNotMatch(JSON.stringify(refs),/https|ABC-123 /);
});
test('injected and scheduled messages are not human inputs',()=>{
  assert.equal(classifyInput('hello',c,{provenance:'harness'}).actor,'automated');
  assert.equal(classifyInput('<environment_context>stuff</environment_context>',c).actor,'automated');
  assert.equal(classifyInput('<scheduled-task>job</scheduled-task>',c).input_type,'scheduled');
  assert.equal(classifyInput('please fix ABC-123',c,{provenance:'user'}).actor,'human');
});
