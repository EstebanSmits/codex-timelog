import { buildReport as sharedReport } from './shared/report.mjs';
import { readGroups } from './shared/groups.mjs';

const formatters = new Map();
export function dayKey(t, zone) {
  if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  const parts = formatters.get(zone).formatToParts(new Date(t));
  const get = type => parts.find(p => p.type === type).value;
  return get('year') + '-' + get('month') + '-' + get('day');
}
export function validDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
}
export function shiftDay(day, n) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
export function periodRange(period, zone, now = new Date()) {
  const today = dayKey(now, zone);
  if (period === 'today') return { from: today, to: today };
  if (period === 'month') return { from: today.slice(0, 7) + '-01', to: today };
  if (period === 'last-month') {
    const to = shiftDay(today.slice(0, 7) + '-01', -1);
    return { from: to.slice(0, 7) + '-01', to };
  }
  if (period === 'week') {
    const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
    return { from: shiftDay(today, -((weekday + 6) % 7)), to: today };
  }
  throw Error('Invalid period');
}

// Find local date boundaries by searching instants, including DST transitions.
export function splitDays(start, end, zone) {
  const out = [];
  while (start < end) {
    const date = dayKey(start, zone);
    let hi = Math.min(end, start + 36 * 3600000);
    if (dayKey(hi - 1, zone) !== date) {
      let lo = start;
      while (hi - lo > 1) {
        const mid = Math.floor((hi + lo) / 2);
        if (dayKey(mid, zone) === date) lo = mid; else hi = mid;
      }
    }
    out.push({ start, end: hi, date });
    start = hi;
  }
  return out;
}
export function unionMs(intervals) {
  let total = 0, end = -Infinity;
  for (const [a, b] of [...intervals].sort((x, y) => x[0] - y[0])) {
    if (b > end) { total += b - Math.max(a, end); end = b; }
  }
  return total;
}

const columns = {
  daily: ['date','project','repository','ticket'],
  timesheet: ['project','ticket'],
  project: ['project'], ticket: ['ticket'], branch: ['branch'],
  'project-branch': ['project','repository','branch','ticket'],
  reference: ['ticket'], 'project-reference': ['project','ticket'],
  day: ['date'], model: ['model'], tool: ['tool'], session: ['date','project','repository','ticket','branch','session']
};

export function buildReport(events, config, options = {}) {
  const group = options.group || 'daily';
  if (!Object.hasOwn(columns, group)) throw Error('Invalid group');
  const logged = events.map(e => ({ ...e, t: e.t ?? Date.parse(e.ts) }))
    .filter(e => Number.isFinite(e.t)).sort((a,b) => a.t - b.t);
  return sharedReport(logged, { ...config, breakThreshold: config.breakThresholdSeconds }, {
    ...options, columns: columns[group],
    groups: options.groups || (config.directory ? readGroups(config.directory) : new Map())
  });
}

const csvCell = value => {
  let s = String(value ?? '');
  if (/^\s*[=+@-]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
};
export function renderReport(report, format = 'text') {
  if (format === 'json') return JSON.stringify(report, null, 2) + '\n';
  const keys = [...new Set(report.rows.flatMap(Object.keys))];
  if (format === 'csv') return keys.length ?
    [keys.map(csvCell).join(','), ...report.rows.map(r => keys.map(k => csvCell(r[k])).join(','))].join('\n') + '\n' :
    'date,attention_s,window_s,agent_s\n';
  const lines = ['Codex time log', '', ...Object.entries(report.totals).map(([k,v]) => k + ': ' + v), ''];
  if (keys.length) {
    const esc = v => String(v ?? '').replaceAll('|','\\|').replace(/[\r\n]/g,' ');
    lines.push('| ' + keys.join(' | ') + ' |', '| ' + keys.map(()=>'---').join(' | ') + ' |');
    for (const r of report.rows) lines.push('| ' + keys.map(k => esc(r[k])).join(' | ') + ' |');
  }
  return [...lines, '', ...report.warnings.map(w => '- ' + w)].join('\n') + '\n';
}
