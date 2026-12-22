---
name: time-report
description: Generate local Codex time estimates and timesheets by project, ticket, branch, reference, day or model, including billable-time review and exports.
---

Use the bundled `bin/codex-timelog.mjs` with Node.js. Resolve the plugin root two directories above this skill directory. Run the CLI from its absolute path, quoting paths for the current shell.

For field definitions and attribution rules, consult the bundled `docs/CONCEPTS.md`, `docs/event.schema.json` and `docs/report.schema.json` at the plugin root. Use the JSON report for calculations and preserve its warnings.

Use `report --period today|week|month|last-month` or inclusive `--from` and `--to` dates. Select `--group daily|timesheet|project|ticket|branch|project-branch|reference|project-reference|day|model|session` and apply `--project`, `--ticket`, `--branch` or `--model` when requested. Use `--format json` for calculations and `--format markdown|csv` for exports. The default output goes to stdout. Use `--out` only when the user requests a file; existing files are never overwritten.

For PR, issue, Jira, Linear or Azure reference breakdowns use `--group project-reference`. Matches are candidates from user prompts or ticket metadata. Multiple candidates share a single row and need review. Missing references remain unassigned.

For project and branch breakdowns use `--group project-branch`. Explain that `branch-from-session-start` indicates historical branch evidence that may not reflect later branch changes. Unknown branches remain unknown.

For billable review use `--group session` and explain that estimates and observed turn windows do not establish human labor or approved billable hours. Use `--uncertain` to show sessions with missing boundaries or turn IDs, breaks, interruptions or historical inference. Include warnings and overlap-adjusted totals in summaries. Project rows may overlap across sessions.

Always surface hook status warnings from the CLI, even when the report contains historical data or the total is zero. If hooks need trust, tell the user to review Codex Time Log hooks in Settings > Hooks or /hooks. If status is unavailable, say so. Do not claim tracking is active without evidence.

Do not inspect conversation content or expose local repository paths. If there is no data, use the time-backfill skill when requested.
