import { validateConfig } from '../lib/config.mjs';
import { buildReport, renderReport } from '../lib/report.mjs';
const config = validateConfig({ timeZone: 'America/Chicago', projectTypes: { 'Demo App': 'client', 'Studio Ops': 'internal' } });
const events = [
  ['2026-01-05T15:00:00Z', 'SessionStart', 'demo1', 'Demo App', 'ABC-123'],
  ['2026-01-05T15:02:00Z', 'UserPromptSubmit', 'demo1', 'Demo App', 'ABC-123'],
  ['2026-01-05T15:12:00Z', 'Stop', 'demo1', 'Demo App', 'ABC-123'],
  ['2026-01-05T15:15:00Z', 'SessionEnd', 'demo1', 'Demo App', 'ABC-123'],
  ['2026-01-05T15:08:00Z', 'SessionStart', 'demo2', 'Studio Ops', null],
  ['2026-01-05T15:18:00Z', 'SessionEnd', 'demo2', 'Studio Ops', null]
].map(([ts, event, session, project, ticket]) => ({ ts, event, session, project, ticket,
  turn: ['UserPromptSubmit', 'Stop'].includes(event) ? 'demo-turn' : null, source: 'live' }));
process.stdout.write('# Fictional sample report\n\n' + renderReport(buildReport(events, config,
  { from: '2026-01-05', to: '2026-01-05', group: 'timesheet' }), 'markdown'));
