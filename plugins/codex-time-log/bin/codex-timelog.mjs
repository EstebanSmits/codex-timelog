#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../lib/config.mjs';
import { readLogs } from '../lib/events.mjs';
import { backfill, discoverHistory } from '../lib/history.mjs';
import { probeHooks } from '../lib/hook-status.mjs';
import { buildReport, periodRange, validDay, renderReport } from '../lib/report.mjs';

const help = `Usage: node bin/codex-timelog.mjs [report|backfill|init|status] [options]
Report: --period today|week|month|last-month  --from YYYY-MM-DD --to YYYY-MM-DD
        --group daily|timesheet|project|ticket|branch|project-branch|reference|project-reference|day|model|session
        --project NAME --ticket ID --branch NAME --model NAME --uncertain
        --format text|markdown|csv|json
        --out NEW_FILE
Backfill: --from YYYY-MM-DD --to YYYY-MM-DD [--import]
          Preview is the default. Import writes local metadata only.
Status: show local log directory and tracking state.
Init: inspect available history and setup guidance without importing. Use --format json for JSON.
No command runs the default report. Dates are inclusive in the configured zone.`;

function parse(args) {
  const opts = {};
  const values = new Set(['period','from','to','group','project','ticket','branch','model','format','out']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) throw Error('Unexpected argument');
    const key = a.slice(2);
    if (Object.hasOwn(opts, key)) throw Error('Duplicate option: ' + a);
    if (['help','uncertain','import'].includes(key)) opts[key] = true;
    else if (values.has(key)) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error('Missing value for ' + a);
      opts[key] = args[++i];
    } else throw Error('Unknown option: ' + a);
  }
  for (const k of ['from','to']) if (opts[k] && !validDay(opts[k])) throw Error('Invalid date for --' + k);
  if (opts.from && opts.to && opts.from > opts.to) throw Error('--from must precede --to');
  return opts;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('--') ? args.shift() : 'report';
  const opts = parse(args);
  if (opts.help || cmd === 'help') { process.stdout.write(help + '\n'); return; }
  if (!['report','backfill','init','status'].includes(cmd)) throw Error('Unknown command');
  const allowed = cmd === 'report' ? ['period','from','to','group','project','ticket','branch','model','uncertain','format','out'] :
    cmd === 'backfill' ? ['from','to','import'] : cmd === 'init' ? ['format'] : [];
  if (Object.keys(opts).some(k => !allowed.includes(k))) throw Error('Option not supported for ' + cmd);
  const config = loadConfig();
  if (cmd === 'status') {
    const hooks = await probeHooks();
    console.log(JSON.stringify({ enabled: config.enabled, directory: config.directory, timeZone: config.timeZone, hooks }, null, 2)); return;
  }
  const logs = readLogs(config.directory);
  if (cmd === 'init') {
    if (opts.format && !['text','json'].includes(opts.format)) throw Error('Invalid init format');
    const live = new Set(logs.events.filter(e => e.source === 'live').map(e => e.session));
    const imported = new Set(logs.events.filter(e => e.source === 'backfill').map(e => e.session));
    const history = await discoverHistory(config, { liveSessions: live, importedSessions: imported });
    const hooks = await probeHooks();
    const guidance = [];
    if (!config.enabled) guidance.push('Live tracking is disabled. Set enabled to true in config.json when ready.');
    if (hooks.warning) guidance.push(hooks.warning);
    if (history.importableSessions || (history.liveSessions && (history.sessionsWithBranches || history.sessionsWithReferences))) {
      const cli = fileURLToPath(import.meta.url);
      guidance.push('Preview available history with: node "' + cli + '" backfill --from ' +
        history.earliest + ' --to ' + history.latest);
      guidance.push('After reviewing the preview, repeat with --import to write historical metadata.');
    } else guidance.push('No additional importable local sessions were found.');
    guidance.push('History depends on retained Codex rollouts. Reference candidates can come from user prompts or recorded branch metadata; durations are estimates.');
    const result = { timeZone: config.timeZone, enabled: config.enabled, hooks, history, guidance, warnings: logs.warnings };
    if (opts.format === 'json') console.log(JSON.stringify(result, null, 2));
    else {
      console.log('Codex Time Log setup (read-only)');
      console.log('Available history: ' + (history.earliest || 'none') + ' to ' + (history.latest || 'none') + ' (' + config.timeZone + ')');
      console.log('Usable sessions: ' + history.usableSessions + '; importable: ' + history.importableSessions +
        '; already imported: ' + history.alreadyImported + '; already live: ' + history.liveSessions +
        '; with ticket metadata: ' + history.sessionsWithTickets + '; with branch metadata: ' + history.sessionsWithBranches +
        '; with prompt references: ' + history.sessionsWithReferences);
      console.log('Unreadable files: ' + history.unreadable + '; unsupported or empty: ' + history.unsupported);
      console.log('Hook status: ' + hooks.state);
      for (const line of [...guidance, ...logs.warnings]) console.log('- ' + line);
    }
    return;
  }
  if (cmd === 'backfill') {
    const liveSessions = new Set(logs.events.filter(e => e.source === 'live').map(e => e.session));
    const result = await backfill(config, { ...opts, commit: !!opts.import, liveSessions });
    console.log(JSON.stringify({ mode: opts.import ? 'import' : 'preview', ...result, warnings: logs.warnings }, null, 2)); return;
  }
  if (opts.period && (opts.from || opts.to)) throw Error('Use either --period or date bounds');
  const range = opts.from || opts.to ? { from: opts.from, to: opts.to } : periodRange(opts.period || config.defaultPeriod, config.timeZone);
  const group = opts.group || 'daily';
  if (!['daily','timesheet','project','ticket','branch','project-branch','reference','project-reference','day','model','session'].includes(group)) throw Error('Invalid group');
  const format = opts.format || 'text';
  if (!['text','markdown','csv','json'].includes(format)) throw Error('Invalid format');
  const report = buildReport(logs.events, config, { ...opts, ...range, group, model: opts.model });
  const hooks = await probeHooks();
  if (!config.enabled) report.warnings.unshift('Live tracking is disabled in config.json.');
  if (hooks.warning) report.warnings.unshift(hooks.warning);
  if (config.enabled && !logs.events.some(e => e.source === 'live'))
    report.warnings.unshift('No live events have been recorded yet. Historical imports cannot verify ongoing tracking.');
  report.hooks = hooks;
  report.warnings.unshift(...logs.warnings);
  const output = renderReport(report, format);
  if (format === 'csv') for (const warning of report.warnings) console.error('Warning: ' + warning);
  if (opts.out) writeFileSync(opts.out, output, { flag: 'wx', mode: 0o600 });
  else process.stdout.write(output);
}
main().catch(e => { console.error('Codex Time Log: ' + e.message); process.exitCode = 1; });
