// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// Optional project groups: several repositories reported
// under one name. Kept apart from the events and applied
// when a report is made, so a change works at once and
// for old sessions too.
//
// groups.json: { "Acme": ["acme-api", "acme-web"] }

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const fileIn = (dir) => join(dir, 'groups.json');

// Throws on a damaged file, so that it is never ignored
// in a report or overwritten.
function readGroups(dir) {
  let raw;
  try {
    raw = readFileSync(fileIn(dir), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return new Map();
    throw err;
  }
  let groups;
  try {
    groups = new Map(Object.entries(JSON.parse(raw)));
  } catch {
    groups = null;
  }
  const valid =
    groups &&
    [...groups.values()].every(
      (repos) =>
        Array.isArray(repos) &&
        repos.every((r) => typeof r === 'string')
    );
  if (!valid) {
    throw new Error(
      `${fileIn(dir)} is damaged. Fix or delete it.`
    );
  }
  return groups;
}

function writeGroups(dir, groups) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    fileIn(dir),
    JSON.stringify(Object.fromEntries(groups), null, 2) + '\n'
  );
}

// A repository is in one group at most, or its time
// would be counted twice.
function addToGroup(groups, name, repos) {
  const result = removeRepos(groups, repos);
  result.set(name, [...(result.get(name) || []), ...new Set(repos)]);
  return result;
}

function removeRepos(groups, repos) {
  return new Map(
    [...groups]
      .map(([name, had]) => [
        name,
        had.filter((r) => !repos.includes(r)),
      ])
      .filter(([, left]) => left.length)
  );
}

// Without a group, a repository is its own project.
function projectNamer(groups) {
  const names = new Map(
    [...groups].flatMap(([name, repos]) =>
      repos.map((r) => [r, name])
    )
  );
  return (repository) => names.get(repository) || repository;
}

export {
  addToGroup,
  projectNamer,
  readGroups,
  removeRepos,
  writeGroups,
};
