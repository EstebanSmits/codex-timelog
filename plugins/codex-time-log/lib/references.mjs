// Extract identifiers only. Never retain prompt text or complete URLs.
export function extractReferences(text, source, repository = null) {
  if (typeof text !== 'string') return [];
  const refs = new Map();
  function add(type, id, repo = null) {
    if (refs.size >= 64) return;
    const ref = { type, id, ...(repo ? { repository: repo } : {}), source };
    refs.set(type + ':' + (repo || '') + ':' + id, ref);
  }
  const repo = typeof repository === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ? repository : null;
  for (const m of text.matchAll(/https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(pull|issues)\/(\d{1,12})\b/gi))
    add(m[2].toLowerCase() === 'pull' ? 'github-pr' : 'github-issue', m[3], m[1]);
  for (const m of text.matchAll(/https?:\/\/[^\s/]+\/browse\/([A-Z][A-Z0-9]{1,15}-\d{1,12})\b/gi))
    add('ticket', m[1].toUpperCase());
  for (const m of text.matchAll(/https?:\/\/linear\.app\/[^\s/]+\/issue\/([A-Z][A-Z0-9]{1,15}-\d{1,12})\b/gi))
    add('ticket', m[1].toUpperCase());
  for (const m of text.matchAll(/\b[A-Z][A-Z0-9]{1,15}-\d{1,12}\b/g)) add('ticket', m[0]);
  for (const m of text.matchAll(/\bAB#(\d{1,12})\b/gi)) add('azure-work-item', m[1]);
  for (const m of text.matchAll(/\b(PR|pull request|issue)\s*#(\d{1,12})\b/gi))
    add(m[1].toLowerCase() === 'issue' ? 'github-issue' : 'github-pr', m[2], repo);
  // An explicit link supplies scope for an otherwise unqualified mention.
  for (const [key, ref] of refs) {
    if (ref.repository || !['github-pr', 'github-issue'].includes(ref.type)) continue;
    if ([...refs.values()].some(other => other.repository && other.type === ref.type && other.id === ref.id)) refs.delete(key);
  }
  return [...refs.values()];
}

export function referenceLabel(ref, config) {
  if (!ref || typeof ref.id !== 'string' || !['ticket','github-pr','github-issue','azure-work-item'].includes(ref.type)) return null;
  if (ref.type === 'ticket') return /^[A-Z][A-Z0-9]{1,15}-\d{1,12}$/.test(ref.id) ? ref.id : null;
  if (!/^\d{1,12}$/.test(ref.id)) return null;
  if (ref.type === 'azure-work-item') return 'AB#' + ref.id;
  if (ref.repository && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(ref.repository)) return null;
  const repo = ref.repository && Object.hasOwn(config.exportReferenceRepositories || {}, ref.repository)
    ? config.exportReferenceRepositories[ref.repository] : ref.repository;
  return (ref.type === 'github-pr' ? 'PR ' : 'Issue ') + (repo ? repo + '#' : '#') + ref.id;
}

export function mergeReferences(...lists) {
  const refs = new Map();
  for (const ref of lists.flatMap(list => Array.isArray(list) ? list : [])) {
    if (!ref || typeof ref.id !== 'string') continue;
    const key = JSON.stringify([ref.type, ref.repository || '', ref.id]);
    if (!refs.has(key) && refs.size < 64) refs.set(key, ref);
  }
  return [...refs.values()];
}
