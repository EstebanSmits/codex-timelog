import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute, resolve, relative, basename } from 'node:path';
import { execFileSync } from 'node:child_process';

export const logDirectory = () => process.env.CODEX_TIMELOG_DIR || join(homedir(), '.codex', 'timelog-shared');
export const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex');
const defaults = () => ({
  enabled: true, logDirectory: null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  breakThresholdSeconds: 900, defaultPeriod: 'week', projectMappings: [], projectPattern: null, logDirs: [],
  ticketPatterns: ['\\b([A-Z][A-Z0-9]+-[0-9]+)\\b'], sessionOverrides: {}, exportNames: {}, exportBranches: {}, exportReferenceRepositories: {}, projectTypes: {},
  privacy: { promptTicketDetection: true, storeRepositoryRoot: false, storeBranch: true, referenceDetection: true, historicalReferenceDetection: true }
});

export function validateConfig(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Configuration must be an object');
  const c = { ...defaults(), ...raw, privacy: { ...defaults().privacy, ...raw.privacy } };
  if (typeof c.enabled !== 'boolean' || typeof c.privacy.promptTicketDetection !== 'boolean' || typeof c.privacy.storeRepositoryRoot !== 'boolean' || typeof c.privacy.storeBranch !== 'boolean') throw Error('Invalid tracking or privacy setting');
  if (typeof c.privacy.referenceDetection !== 'boolean' || typeof c.privacy.historicalReferenceDetection !== 'boolean') throw Error('Invalid reference privacy setting');
  if (!Number.isInteger(c.breakThresholdSeconds) || c.breakThresholdSeconds < 1 || c.breakThresholdSeconds > 86400) throw Error('breakThresholdSeconds must be 1–86400');
  if (!['today', 'week', 'month'].includes(c.defaultPeriod)) throw Error('Invalid defaultPeriod');
  if (c.logDirectory !== null && (typeof c.logDirectory !== 'string' || !isAbsolute(c.logDirectory))) throw Error('logDirectory must be absolute');
  try { new Intl.DateTimeFormat('en', { timeZone: c.timeZone }).format(); } catch { throw Error('Invalid timeZone'); }
  if (typeof c.timeZone !== 'string') throw Error('Invalid timeZone');
  const pattern = p => {
    if (typeof p !== 'string' || p.length > 256 || /\([^)]*[+*][^)]*\)[+*{]/.test(p)) throw Error('Invalid or unsafe regular expression');
    try { return new RegExp(p); } catch { throw Error('Invalid regular expression'); }
  };
  if (!Array.isArray(c.ticketPatterns)) throw Error('ticketPatterns must be an array');
  c.ticketPatterns.forEach(pattern);
  if (c.projectPattern !== null) pattern(c.projectPattern);
  if (!Array.isArray(c.projectMappings) || c.projectMappings.some(m => !m || typeof m.path !== 'string' || !isAbsolute(m.path) || typeof m.project !== 'string' || !m.project)) throw Error('Invalid projectMappings');
  if (!Array.isArray(c.logDirs) || c.logDirs.some(d => typeof d !== 'string' || !isAbsolute(d))) throw Error('Invalid logDirs');
  for (const key of ['sessionOverrides', 'exportNames', 'exportBranches', 'exportReferenceRepositories', 'projectTypes']) {
    if (!c[key] || typeof c[key] !== 'object' || Array.isArray(c[key])) throw Error('Invalid ' + key);
  }
  for (const v of Object.values(c.exportNames)) if (typeof v !== 'string' || !v) throw Error('Invalid exportNames');
  for (const v of Object.values(c.exportBranches)) if (typeof v !== 'string' || !v) throw Error('Invalid exportBranches');
  for (const v of Object.values(c.exportReferenceRepositories)) if (typeof v !== 'string' || !v) throw Error('Invalid exportReferenceRepositories');
  for (const v of Object.values(c.projectTypes)) if (!['client', 'internal'].includes(v)) throw Error('Invalid projectTypes');
  for (const v of Object.values(c.sessionOverrides)) {
    if (!v || typeof v !== 'object' || Object.entries(v).some(([k, s]) => !['project', 'ticket', 'branch'].includes(k) || (s !== null && typeof s !== 'string'))) throw Error('Invalid sessionOverrides');
  }
  return c;
}

export function loadConfig() {
  let raw;
  try { raw = JSON.parse(readFileSync(join(logDirectory(), 'config.json'), 'utf8')); }
  catch (e) {
    if (e.code !== 'ENOENT') throw Error('Cannot read configuration');
    raw = {};
    if (!process.env.CODEX_TIMELOG_DIR) {
      try {
        raw = JSON.parse(readFileSync(join(homedir(), '.codex', 'timelog', 'config.json'), 'utf8'));
        // Keep the old directory intact. Copy settings without redirecting writes into it.
        delete raw.logDirectory;
      } catch (legacy) { if (legacy.code !== 'ENOENT') throw Error('Cannot read legacy configuration'); }
    }
  }
  const c = validateConfig(raw);
  return { ...c, directory: process.env.CODEX_TIMELOG_DIR || c.logDirectory || logDirectory() };
}

export function matchTicket(value, c) {
  if (typeof value !== 'string') return null;
  for (const p of c.ticketPatterns) {
    const m = value.match(new RegExp(p));
    const id = m && (m[1] || m[0]);
    if (id && /^(?:[A-Za-z][A-Za-z0-9]{0,30}-[0-9]{1,12}|#[0-9]{1,12})$/.test(id)) return id.toUpperCase();
  }
  return null;
}

export function safeBranch(value) {
  if (typeof value !== 'string' || !value || value.length > 255 ||
      /[\x00-\x20\x7f~^:?*[\\]/.test(value) || value.includes('..') || value.includes('@{')) return null;
  return value;
}

export function branchTicket(value, c) {
  if (!safeBranch(value)) return null;
  const issue = value.match(/(?:^|[/_-])(?:issue|gh)[/-](\d{1,12})(?:$|[/_-])/i);
  return matchTicket(value, c) || (issue ? '#' + issue[1] : null);
}

function git(cwd, args) {
  try { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 500, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; }
  catch { return null; }
}

export function projectFromPath(cwd, root, c) {
  const p = resolve(cwd);
  const mappings = [...c.projectMappings].sort((a, b) => b.path.length - a.path.length);
  for (const m of mappings) {
    const rel = relative(resolve(m.path), p);
    if (rel !== '..' && !rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && !isAbsolute(rel)) return m.project;
  }
  if (c.projectPattern) {
    const m = p.replaceAll('\\', '/').match(new RegExp(c.projectPattern));
    if (m?.[1]) return m[1];
  }
  return basename(root || p) || 'unknown';
}

export function detectContext(cwd, c, { historical = false } = {}) {
  // Historical paths may have moved. Never use today's branch as historical evidence.
  const root = historical ? null : git(cwd, ['rev-parse', '--show-toplevel']);
  const branch = historical ? null : git(cwd, ['branch', '--show-current']);
  return { project: projectFromPath(cwd, root, c), repositoryRoot: root,
    branch: c.privacy.storeBranch ? safeBranch(branch) : null, ticket: branchTicket(branch, c) };
}
