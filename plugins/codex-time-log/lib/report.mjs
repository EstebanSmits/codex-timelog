import { referenceLabel } from './references.mjs';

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

export function buildReport(events, config, options = {}) {
  const { from, to, project, ticket, branch, model, group = 'daily', uncertain = false } = options;
  const bySession = new Map();
  for (const raw of events) {
    const ts = Date.parse(raw.ts);
    if (!raw.session || !Number.isFinite(ts)) continue;
    const override = Object.hasOwn(config.sessionOverrides, raw.session) ? config.sessionOverrides[raw.session] : {};
    const e = { ...raw, ...override, time: ts };
    if (!bySession.has(e.session)) bySession.set(e.session, []);
    bySession.get(e.session).push(e);
  }
  const rows = new Map(), intervals = [], agentIntervals = [], elapsedIntervals = [];
  const warnings = new Set();
  let sessionSum = 0, incomplete = 0;
  const matchedSessions = new Set();
  const inRange = date => (!from || date >= from) && (!to || date <= to);
  const matches = e => (!project || e.project?.toLowerCase() === project.toLowerCase()) &&
    (!ticket || e.ticket?.toUpperCase() === ticket.toUpperCase()) &&
    (!branch || e.branch === branch) &&
    (!model || e.model?.toLowerCase() === model.toLowerCase());
  const label = p => Object.hasOwn(config.exportNames, p) ? config.exportNames[p] : p;
  function referencesFor(e) {
    const labels = (Array.isArray(e.references) ? e.references : []).map(r => referenceLabel(r, config)).filter(Boolean);
    const scopedIssue = typeof e.ticket === 'string' && e.ticket.startsWith('#') &&
      (e.references || []).some(r => r.type === 'github-issue' && '#' + r.id === e.ticket);
    if (!scopedIssue && e.ticket && /^(?:[A-Z][A-Z0-9]{1,15}-\d{1,12}|#\d{1,12})$/.test(e.ticket)) labels.push(e.ticket);
    return [...new Set(labels)].sort();
  }
  function rowFor(e, date) {
    const p = label(e.project || '(unknown)'), t = e.ticket || '(no ticket)', m = e.model || '(unknown)';
    const b = e.branch && Object.hasOwn(config.exportBranches, e.branch) ? config.exportBranches[e.branch] : e.branch || '(unknown)';
    const refs = referencesFor(e);
    const reference = refs.length > 1 ? '(multiple candidates)' : refs[0] || '(unassigned)';
    const fields = group === 'daily' ? { date, project: p, ticket: t } :
      group === 'timesheet' ? { project: p, ticket: t } :
      group === 'project' ? { project: p } : group === 'ticket' ? { ticket: t } :
      group === 'model' ? { model: m } :
      group === 'branch' ? { branch: b } :
      group === 'reference' ? { reference, candidates: refs } :
      group === 'project-reference' ? { project: p, reference, candidates: refs } :
      group === 'project-branch' ? { project: p, branch: b, ticket: t } :
      group === 'session' ? { date, session: e.session, project: p, ticket: t, branch: b } : { date };
    if (fields.project) fields.type = Object.hasOwn(config.projectTypes, e.project) ? config.projectTypes[e.project] : 'unknown';
    const key = JSON.stringify(fields);
    if (!rows.has(key)) rows.set(key, { fields, ms: 0, sessions: new Set(), flags: new Set() });
    return rows.get(key);
  }
  for (const [session, list] of bySession) {
    list.sort((a, b) => a.time - b.time);
    const turns = new Map();
    for (const e of list) {
      if (e.event === 'UserPromptSubmit' && e.turn) turns.set(e.turn, e);
      else if (e.turn && turns.has(e.turn)) {
        const prompt = turns.get(e.turn);
        if (!e.ticket) e.ticket = prompt.ticket;
        if (!e.references?.length) e.references = prompt.references;
      }
    }
    let open = null, missingBoundary = false;
    const bounds = [];
    for (const e of list) {
      if (e.event === 'SessionStart' && !open) open = e;
      else if (e.event === 'SessionEnd') {
        if (open) { bounds.push([open, e]); open = null; }
        else missingBoundary = true;
      } else if (!open && !['SessionStart', 'SessionEnd'].includes(e.event)) missingBoundary = true;
    }
    const flags = new Set(['estimated']);
    if (open || missingBoundary || !bounds.length) flags.add('missing-boundary');
    if (list.some(e => e.source === 'backfill')) flags.add('historical-inference');
    if (list.some(e => e.branchSource === 'backfill-session-start')) flags.add('branch-from-session-start');
    if (list.some(e => e.event === 'Interrupt')) flags.add('interrupted');
    if (list.some(e => ['UserPromptSubmit', 'Stop', 'Interrupt'].includes(e.event) && !e.turn)) flags.add('missing-turn-id');
    for (let i = 0; i + 1 < list.length; i++) {
      if (list[i + 1].time - list[i].time >= config.breakThresholdSeconds * 1000) flags.add('break-excluded');
    }
    // The review view selects sessions with additional uncertainty beyond estimation.
    if (uncertain && flags.size === 1) continue;
    if (list.some(e => Array.isArray(e.references) && e.references.length)) flags.add('reference-candidate');
    let included = false;
    for (let i = 0; i < list.length; i++) {
      const e = list[i], next = list[i + 1];
      if (!matches(e)) continue;
      const gap = next ? next.time - e.time : 0;
      const duration = next && !['SessionEnd', 'Interrupt'].includes(e.event) &&
        gap > 0 && gap < config.breakThresholdSeconds * 1000 ? gap : 0;
      const pieces = duration ? splitDays(e.time, e.time + duration, config.timeZone) :
        [{ start: e.time, end: e.time, date: dayKey(e.time, config.timeZone) }];
      for (const piece of pieces) {
        if (!inRange(piece.date)) continue;
        included = true; matchedSessions.add(session);
        const row = rowFor(e, piece.date);
        row.ms += piece.end - piece.start; row.sessions.add(session);
        for (const f of flags) row.flags.add(f);
        if (piece.end > piece.start) {
          intervals.push([piece.start, piece.end]); sessionSum += piece.end - piece.start;
        }
      }
    }
    // Observed processing windows use matched prompt/stop pairs, without break interpolation.
    const pending = new Map();
    for (const e of list) {
      if (!e.turn) continue;
      const key = e.turn;
      if (e.event === 'UserPromptSubmit') pending.set(key, e);
      if (['Stop', 'Interrupt'].includes(e.event) && pending.has(key)) {
        const p = pending.get(key); pending.delete(key);
        if (p.source === 'live' && e.source === 'live' && matches(p) && e.time > p.time)
          for (const s of splitDays(p.time, e.time, config.timeZone))
            if (inRange(s.date)) agentIntervals.push([s.start, s.end]);
      }
    }
    for (const [first, last] of bounds) if (matches(first))
      for (const s of splitDays(first.time, last.time, config.timeZone))
        if (inRange(s.date)) elapsedIntervals.push([s.start, s.end]);
    if (included && flags.has('missing-boundary')) incomplete++;
  }
  if (incomplete) warnings.add(incomplete + ' session(s) lack complete boundaries.');
  if (events.some(e => e.source === 'backfill')) warnings.add('Backfill uses unstable rollout metadata and inferred turn starts.');
  const result = [...rows.values()].map(r => ({ ...r.fields, estimatedSeconds: r.ms / 1000,
    sessions: r.sessions.size, quality: [...r.flags].sort() }));
  result.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
  return { range: { from: from || null, to: to || null, timeZone: config.timeZone }, group,
    totals: { sessionSumEstimatedSeconds: sessionSum / 1000, unionEstimatedSeconds: unionMs(intervals) / 1000,
      observedTurnUnionSeconds: unionMs(agentIntervals) / 1000, boundedSessionUnionSeconds: unionMs(elapsedIntervals) / 1000,
      sessions: matchedSessions.size }, rows: result,
    warnings: [...warnings, 'Estimates include possible processing and review time. They do not establish billable labor.',
      'Rows sum per-session intervals. Overlaps may appear in multiple projects. Union totals count overlapping time once.',
      ...(['reference', 'project-reference'].includes(group) ? ['References are candidates from prompts or ticket metadata. Multiple candidates share one row and require review.'] : [])] };
}

const csvCell = value => {
  let s = Array.isArray(value) ? value.join('|') : String(value ?? '');
  // Prevent spreadsheet formula execution in exported labels.
  if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
};
export function renderReport(report, format = 'text') {
  if (format === 'json') return JSON.stringify(report, null, 2) + '\n';
  const keys = [...new Set(report.rows.flatMap(Object.keys))];
  if (format === 'csv') return keys.length ? [keys.map(csvCell).join(','), ...report.rows.map(r => keys.map(k => csvCell(r[k])).join(','))].join('\n') + '\n' : 'estimatedSeconds,sessions\n';
  const header = 'Codex time estimate (' + (report.range.from || 'all') + ' to ' + (report.range.to || 'all') + ', ' + report.range.timeZone + ')';
  const escape = x => String(x ?? '').replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
  const lines = [header, '', 'Session sum: ' + report.totals.sessionSumEstimatedSeconds + ' s',
    'Overlap-adjusted union: ' + report.totals.unionEstimatedSeconds + ' s',
    'Observed turn windows (union): ' + report.totals.observedTurnUnionSeconds + ' s',
    'Bounded session envelopes (union): ' + report.totals.boundedSessionUnionSeconds + ' s',
    'Sessions: ' + report.totals.sessions, ''];
  if (keys.length) {
    lines.push('| ' + keys.join(' | ') + ' |', '| ' + keys.map(() => '---').join(' | ') + ' |');
    for (const r of report.rows) lines.push('| ' + keys.map(k => escape(Array.isArray(r[k]) ? r[k].join(', ') : r[k])).join(' | ') + ' |');
  } else lines.push('No matching activity.');
  lines.push('', ...report.warnings.map(w => '- ' + w));
  return lines.join('\n') + '\n';
}
