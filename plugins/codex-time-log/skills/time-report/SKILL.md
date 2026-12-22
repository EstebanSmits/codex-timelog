---
name: time-report
description: Generate shared Codex and Claude Code time reports with attention, window and agent measures.
---

Run the bundled bin/codex-timelog.mjs with Node.js, resolving the plugin root
two directories above this skill. Consult docs/SCHEMA.md for the shared
definitions and docs/CONCEPTS.md for configuration.

Use report --period today|week|month|last-month or inclusive --from and --to
dates. Use --group daily|timesheet|project|ticket|branch|project-branch|day|model|session
as requested. Filters include --project, --ticket, --branch and --model.
Use --format json for calculations and --format csv or markdown for exports.
Only use --out for a requested new file.

Report attention, window and agent time separately. Preserve warnings,
sources and sensitivity. Never add tool totals or claim estimates are approved
billable hours. Explain missing hook trust and skipped files. Review hooks in
Settings → Hooks or /hooks when needed. Do not expose prompt text.
