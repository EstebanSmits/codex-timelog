// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// Decides whether text in a prompt was sent by the
// person, and which ticket it is about.

// Context the app puts in front of typed text.
const LEADING_CONTEXT =
  /^\s*<(system-reminder|artifact-view-context)\b[^>]*>[\s\S]*?<\/\1>\s*/;

// [start of text, input type]
const AUTOMATED = [
  ['<scheduled-task', 'scheduled'],
  ['<task-notification', 'notification'],
  ['<side-sessions', 'notification'],
  ['<ci-monitor', 'notification'],
  ['<local-command', 'notification'],
  ['<command-', 'notification'],
  ['<system-reminder', 'notification'],
  ['[SYSTEM', 'notification'],
  ['Caveat:', 'notification'],
  ['This session is being continued', 'notification'],
  ['Permission granted for this exact', 'notification'],
  ['<cross-session', 'handoff'],
  ['[Cross-session', 'handoff'],
  ['<agent-message', 'handoff'],
  ['Another Claude session', 'handoff'],
  ['Background (from the session', 'handoff'],
  ['Task (from the session', 'handoff'],
  ['I hit my usage limit while you were', 'handoff'],
];

function stripContext(text) {
  let s = text;
  while (LEADING_CONTEXT.test(s)) {
    s = s.replace(LEADING_CONTEXT, '');
  }
  return s.trim();
}

function classifyPrompt(text) {
  const own = stripContext(text || '');
  // Nothing but injected context.
  if (!own && text?.trim()) {
    return {
      actor: 'automated',
      input_type: 'notification',
      text: own,
    };
  }
  const hit = AUTOMATED.find(([start]) =>
    own.startsWith(start)
  );
  return hit
    ? { actor: 'automated', input_type: hit[1], text: own }
    : { actor: 'human', input_type: 'prompt', text: own };
}

const GITHUB_URL =
  /github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d+)/g;
// One digit is more often a list item than an issue.
const GITHUB_REF = /(?:^|[\s([\w])#([1-9]\d{1,5})\b/g;
const PASTED =
  /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g;
const BRANCH_ISSUE = /(?:^|[/_-])(\d{2,6})(?=[-_]|$)/;

function prefixed(text, config) {
  if (!config.ticketPrefixes.length) return [];
  const re = new RegExp(
    `\\b(?:${config.ticketPrefixes.join('|')})-\\d+\\b`,
    'gi'
  );
  return (text.match(re) || []).map((id) => id.toUpperCase());
}

const ticketName = (ref) =>
  ref.type === 'ticket' ? ref.id : `#${ref.id}`;

// Every ticket, issue and pull request a prompt names.
// The most certain kind comes first.
function referencesInText(text, config) {
  const own = (text || '').replace(PASTED, '').trim();
  // Text that opens with a tag is a template or a log.
  if (!own || own.startsWith('<')) return [];
  const found = [
    ...prefixed(own, config).map((id) => ({
      type: 'ticket',
      id,
    })),
    ...[...own.matchAll(GITHUB_URL)].map((m) => ({
      type: m[2] === 'pull' ? 'github-pr' : 'github-issue',
      id: m[3],
      repository: m[1],
    })),
  ];
  const linked = new Set(found.map(ticketName));
  for (const [, id] of own.matchAll(GITHUB_REF)) {
    // "#42" may be an issue or a pull request.
    if (!linked.has(`#${id}`)) found.push({ type: 'github', id });
  }
  return [
    ...new Map(
      found.map((r) => [JSON.stringify(r), r])
    ).values(),
  ];
}

function ticketInText(text, config) {
  const [first] = referencesInText(text, config);
  return first ? ticketName(first) : null;
}

function ticketInBranch(branch, config) {
  if (!branch || !config.ticketFromBranch) return null;
  const issue = branch.match(BRANCH_ISSUE);
  return (
    prefixed(branch, config)[0] ||
    (issue ? `#${issue[1]}` : null)
  );
}

export {
  classifyPrompt,
  referencesInText,
  stripContext,
  ticketInBranch,
  ticketInText,
  ticketName,
};
