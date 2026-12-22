// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// Builds a timelog.report/1 object.

import { ticketName } from './classify.mjs';
import { dayKeeper } from './days.mjs';
import { projectNamer } from './groups.mjs';
import { total, union } from './intervals.mjs';
import { buildTimeline, summarise } from './timeline.mjs';

const SENSITIVITY = [300, 600, 900, 1800];
const COLUMNS = [
  'date',
  'project',
  'repository',
  'ticket',
  'model',
  'branch',
  'tool',
];

const has = (value, wanted) =>
  !wanted ||
  (value || '').toLowerCase().includes(wanted.toLowerCase());

// Cuts at midnight, then keeps the wanted days and
// labels. Filtering last means a filter never changes
// how time was shared out.
function select(line, days, opts) {
  const wanted = (day, e) =>
    (!opts.from || day >= opts.from) &&
    (!opts.to || day <= opts.to) &&
    has(e.project, opts.project) &&
    has(e.repository, opts.repository) &&
    has(e.ticket, opts.ticket) &&
    has(e.branch, opts.branch) &&
    has(e.model, opts.model);
  const cut = (list) =>
    list
      .flatMap(days.split)
      .filter(([, , e, day]) => wanted(day, e));
  return {
    attention: cut(line.attention),
    window: cut(line.window),
    agent: cut(line.agent),
    waits: cut(line.waits),
    inputs: line.inputs.filter((e) =>
      wanted(days.dayOf(e.t), e)
    ),
  };
}

function groupRows(line, columns, days) {
  const rows = new Map();
  const rowFor = (e, day) => {
    const values = columns.map((c) =>
      c === 'date' ? day : e[c] || null
    );
    const key = JSON.stringify(values);
    if (!rows.has(key)) {
      rows.set(key, {
        labels: Object.fromEntries(
          columns.map((c, i) => [c, values[i]])
        ),
        attention: 0,
        window: 0,
        agent: [],
        inputs: 0,
        sessions: new Set(),
      });
    }
    const row = rows.get(key);
    row.sessions.add(e.parent_session || e.session);
    return row;
  };
  for (const [a, b, e, day] of line.attention) {
    rowFor(e, day).attention += b - a;
  }
  for (const [a, b, e, day] of line.window) {
    rowFor(e, day).window += b - a;
  }
  for (const [a, b, e, day] of line.agent) {
    rowFor(e, day).agent.push([a, b]);
  }
  for (const e of line.inputs) {
    rowFor(e, days.dayOf(e.t)).inputs++;
  }
  return [...rows.values()]
    .map((r) => ({
      ...r.labels,
      attention_s: Math.round(r.attention / 1000),
      window_s: Math.round(r.window / 1000),
      agent_s: Math.round(total(union(r.agent)) / 1000),
      inputs: r.inputs,
      sessions: r.sessions.size,
    }))
    .sort(
      (a, b) =>
        (a.date || '').localeCompare(b.date || '') ||
        b.window_s - a.window_s ||
        b.agent_s - a.agent_s
    );
}

function buildReport(logged, config, opts = {}) {
  const projectOf = projectNamer(opts.groups || new Map());
  const events = logged.map((e) => ({
    ...e,
    project: projectOf(e.repository),
  }));
  const limit = config.breakThreshold;
  const days = dayKeeper(config.timeZone);
  const at = (seconds) =>
    select(buildTimeline(events, seconds * 1000), days, opts);
  const line = at(limit);
  const warnings = [...(opts.warnings || [])];
  if (line.waits.length) {
    const h = total(line.waits) / 3600000;
    warnings.push(
      `${line.waits.length} silent stretches over the ` +
        `limit (${h.toFixed(1)} h) were not counted as ` +
        'agent time.'
    );
  }
  const byBranch = line.window.filter(
    ([, , e]) => e.ticket_source === 'branch'
  );
  const h = total(byBranch) / 3600000;
  if (h >= 0.05) {
    warnings.push(
      `${h.toFixed(1)} h of ticket time rests only on the ` +
        'branch name. Check it if a folder stays on one ' +
        'branch.'
    );
  }
  const several = line.inputs.filter(
    (e) => new Set(e.references?.map(ticketName)).size > 1
  ).length;
  if (several) {
    warnings.push(
      `${several} inputs name more than one ticket. Their ` +
        'time went to one of them.'
    );
  }
  if (line.inputs.some((e) => e.quality === 'inferred')) {
    warnings.push(
      'Some inputs come from old transcripts or hooks ' +
        'that do not mark who sent them.'
    );
  }
  return {
    schema: 'timelog.report/1',
    period: {
      from: opts.from || null,
      to: opts.to || null,
      time_zone: config.timeZone,
      cutoff: events.length
        ? events[events.length - 1].ts
        : null,
    },
    gap_limit_seconds: limit,
    sources: opts.sources || [],
    totals: summarise(line),
    tools: groupRows(line, ['tool'], days),
    rows: groupRows(
      line,
      opts.columns || COLUMNS.slice(0, 4),
      days
    ),
    sensitivity: [...new Set([...SENSITIVITY, limit])]
      .sort((a, b) => a - b)
      .map((s) => {
        const t = summarise(at(s));
        return {
          gap_limit_seconds: s,
          attention_s: t.attention_s,
          window_s: t.window_s,
        };
      }),
    warnings,
  };
}

export { COLUMNS, buildReport };
