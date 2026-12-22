import { execFileSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { classifyPrompt } from './shared/classify.mjs';
import { branchTicket, safeBranch } from './config.mjs';

function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8', timeout: 1000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    }).trim() || null;
  } catch { return null; }
}

// The common Git directory points at the main repository for worktrees.
export function repositoryAt(cwd) {
  const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const root = common && basename(common) === '.git' ? dirname(common) :
    git(cwd, ['rev-parse', '--show-toplevel']);
  return root ? basename(root) : basename(resolve(cwd)) || 'unknown';
}

export function sharedContext(cwd, config, { historical = false, recordedBranch = null, homeRepository = null } = {}) {
  const repository = repositoryAt(cwd);
  const branch = !config.privacy.storeBranch ? null : historical
    ? (!homeRepository || homeRepository === repository ? safeBranch(recordedBranch) : null)
    : safeBranch(git(cwd, ['branch', '--show-current']));
  return { repository, branch };
}

export function classifyInput(text, config, { provenance = null, inputType = null } = {}) {
  if (inputType) return { actor: 'human', input_type: inputType };
  if (provenance && provenance !== 'user') return { actor: 'automated', input_type: 'notification' };
  const c = classifyPrompt(typeof text === 'string' ? text : '');
  if (!text?.trim() || (text.trimStart().startsWith('<') && c.actor === 'human'))
    return { actor: 'automated', input_type: 'notification' };
  return { actor: c.actor, input_type: c.input_type };
}

export function namedReferences(text, config) {
  if (typeof text !== 'string' || text.trimStart().startsWith('<')) return [];
  const refs = new Map();
  const add = (type, id, repository) => refs.set(JSON.stringify([type, id, repository || '']),
    { type, id, ...(repository ? { repository } : {}) });
  for (const m of text.matchAll(/\b[A-Z][A-Z0-9]{1,15}-\d{1,12}\b/g)) add('ticket', m[0]);
  for (const m of text.matchAll(/https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d+)\b/gi))
    add(m[2].toLowerCase() === 'pull' ? 'github-pr' : 'github-issue', m[3], m[1]);
  for (const m of text.matchAll(/\bAB#(\d{1,12})\b/gi)) add('azure-work-item', m[1]);
  const linked = new Set([...refs.values()].filter(r => r.repository).map(r => r.id));
  for (const m of text.matchAll(/(?<![\w#])#([1-9]\d{1,11})\b/g))
    if (!linked.has(m[1])) add('github', m[1]);
  return [...refs.values()].slice(0, 64);
}

export function ticketFromReferences(refs) {
  const r = refs[0];
  return r ? (r.type === 'ticket' ? r.id : '#' + r.id) : null;
}

export function branchLabel(branch, config) {
  return branchTicket(branch, config);
}
