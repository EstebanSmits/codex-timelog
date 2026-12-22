import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from '../lib/config.mjs';
import { dayKey, shiftDay } from '../lib/report.mjs';

export function completedPeriod(cadence, zone, now = new Date()) {
  const today = dayKey(now, zone);
  if (cadence === 'weekly') {
    const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
    const monday = shiftDay(today, -((weekday + 6) % 7));
    return { from: shiftDay(monday, -7), to: shiftDay(monday, -1) };
  }
  if (cadence === 'monthly') {
    const to = shiftDay(today.slice(0, 7) + '-01', -1);
    return { from: to.slice(0, 7) + '-01', to };
  }
  throw Error('Cadence must be weekly or monthly');
}

function main(args) {
  if (args.length !== 4 || args[0] !== '--cadence' || args[2] !== '--destination')
    throw Error('Usage: node deposit-timesheet.mjs --cadence weekly|monthly --destination ABSOLUTE_PATH');
  const [, cadence, , destination] = args;
  if (!isAbsolute(destination)) throw Error('Destination must be an absolute path');
  const config = loadConfig();
  const now = new Date(), range = completedPeriod(cadence, config.timeZone, now);
  const contributor = userInfo().username;
  const sourceId = createHash('sha256').update(hostname() + '\0' + contributor).digest('hex').slice(0, 16);
  const cli = fileURLToPath(new URL('./codex-timelog.mjs', import.meta.url));
  const report = JSON.parse(execFileSync(process.execPath, [cli, 'report', '--from', range.from,
    '--to', range.to, '--group', 'project-reference', '--format', 'json'],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true }));
  if (!report.rows.length) throw Error('No shared events for this period. Configure and backfill the shared log before depositing.');
  report.exportMetadata = { contractVersion: 1, cadence, contributor, sourceId, generatedAt: now.toISOString() };
  mkdirSync(destination, { recursive: true });
  const file = join(destination, cadence + '-' + range.from + '-' + range.to + '-' + sourceId + '.json');
  const checkExisting = () => {
    const existing = JSON.parse(readFileSync(file, 'utf8'));
    if (existing.exportMetadata?.sourceId !== sourceId || existing.exportMetadata?.cadence !== cadence ||
        existing.schema !== 'timelog.report/1' ||
        existing.period?.from !== range.from || existing.period?.to !== range.to)
      throw Error('Existing file does not match this export: ' + file);
  };
  if (existsSync(file)) { checkExisting(); console.log('Already deposited: ' + file); return; }
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    try { linkSync(tmp, file); }
    catch (e) { if (e.code !== 'EEXIST') throw e; checkExisting(); }
  } finally { if (existsSync(tmp)) unlinkSync(tmp); }
  console.log('Deposited: ' + file);
  if (report.hooks?.warning) console.warn(report.hooks.warning);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { main(process.argv.slice(2)); }
  catch (e) { console.error('Timesheet deposit: ' + e.message); process.exitCode = 1; }
}
