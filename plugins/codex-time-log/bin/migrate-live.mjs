import { readdirSync, readFileSync, mkdirSync, copyFileSync, writeFileSync, existsSync, constants } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const hash = s => createHash('sha256').update(s).digest('hex').slice(0,32);
export function convertLegacyLive(source) {
  const root = join(source, 'live'), files = existsSync(root) ? readdirSync(root).filter(f => f.endsWith('.jsonl')).sort() : [];
  const converted = [], problems = [];
  for (const file of files) {
    const events = [];
    for (const [index, line] of readFileSync(join(root,file),'utf8').split('\n').entries()) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e.schema === 'timelog.event/1') { events.push(e); continue; }
        const names = { SessionStart:'session_start', UserPromptSubmit:'input', Stop:'agent_end', Interrupt:'agent_end', SessionEnd:'session_end' };
        if (!names[e.event] || !e.session || !Number.isFinite(Date.parse(e.ts))) throw Error('Unsupported legacy event');
        const base = { schema:'timelog.event/1', id:'codex:legacy:' + hash(file + ':' + index + ':' + line),
          ts:new Date(e.ts).toISOString(), tool:'codex', session:e.session, ...(e.turn ? {turn:e.turn} : {}),
          event:names[e.event], actor:e.event === 'UserPromptSubmit' ? 'automated' : 'agent',
          ...(e.event === 'UserPromptSubmit' ? {input_type:'notification'} : {}),
          repository:e.project || 'unknown', branch:e.branch || null, model:e.model || null,
          source:'live', quality:'inferred', ticket:e.ticket || null, ticket_source:null };
        events.push(base);
        if (e.event === 'Interrupt') events.push({ ...base, id:base.id + ':input', event:'input', actor:'human', input_type:'interruption' });
      } catch { problems.push(file + ':' + (index+1)); }
    }
    converted.push({ file, events });
  }
  return { files:converted, problems };
}

function main(args) {
  const opts = {};
  for (let i=0;i<args.length;i++) {
    if (args[i] === '--apply') opts.apply = true;
    else if (['--source','--destination','--backup'].includes(args[i]) && args[i+1]) opts[args[i].slice(2)] = args[++i];
    else throw Error('Invalid migration option');
  }
  if (!opts.source || !opts.destination || !opts.backup) throw Error('Specify --source, --destination and --backup; add --apply to copy');
  const paths = [opts.source,opts.destination,opts.backup].map(p=>resolve(p));
  const same = (a,b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (paths.some((p,i)=>paths.some((q,j)=>j>i && same(p,q)))) throw Error('Paths must be distinct');
  const [source,destination,backup] = paths, result = convertLegacyLive(source);
  console.log(JSON.stringify({ mode:opts.apply?'copy':'preview', files:result.files.length,
    events:result.files.reduce((n,f)=>n+f.events.length,0), problems:result.problems,
    note:'Legacy prompts lack provenance and are marked automated/inferred. Original files are never changed.' },null,2));
  if (!opts.apply) return;
  if (result.problems.length) throw Error('Resolve invalid records before copying');
  if (existsSync(backup)) throw Error('Backup directory must not already exist');
  const dest = join(destination,'live');
  if (existsSync(dest) && result.files.some(f=>existsSync(join(dest,'converted-'+f.file)))) throw Error('Destination files already exist');
  mkdirSync(backup,{recursive:true,mode:0o700});
  for (const f of result.files) copyFileSync(join(source,'live',f.file),join(backup,f.file),constants.COPYFILE_EXCL);
  mkdirSync(dest,{recursive:true,mode:0o700});
  for (const f of result.files) writeFileSync(join(dest,'converted-'+f.file),f.events.map(e=>JSON.stringify(e)).join('\n')+'\n',
    {flag:'wx',mode:0o600});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch(e) { console.error('Migration: '+e.message); process.exitCode=1; }
}
