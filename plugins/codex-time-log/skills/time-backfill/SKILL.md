---
name: time-backfill
description: Preview or import historical local Codex rollout metadata for time reporting, with optional date bounds.
---

Use the bundled `bin/codex-timelog.mjs` with Node.js. Resolve the plugin root two directories above this skill directory and quote the absolute CLI path for the current shell.

Consult the bundled `docs/CONCEPTS.md` and `docs/event.schema.json` for historical event provenance and field definitions.

Run `backfill` with optional inclusive `--from` and `--to` dates to preview. Run it with `--import` when the user has requested an import. The command stores only derived metadata and preserves live sessions. Repeated imports replace the same session's historical metadata.

To populate branch names and reference candidates on older records, rerun the import after previewing. Legacy live records can receive session-start branch evidence and matching-turn reference candidates without adding historical time. Historical user messages are examined locally for identifiers when reference detection is enabled. Only identifiers and GitHub repository names are retained.

Summarize the preview or import counts and any unreadable files. Rollout formats are unstable and historical turn starts are inferred. Missing end events prevent reliable session elapsed time. Do not reproduce conversation text, and do not claim historical estimates are confirmed billable hours.
