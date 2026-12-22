# Codex Time Log interoperability guide

Contract version 1. This guide and the adjacent JSON Schemas describe the local
formats emitted by Codex Time Log. Contract versions are independent of plugin
release versions. Existing JSONL records have no required version field.

## Start here

- [Event schema](event.schema.json) describes one line in a local JSONL log.
- [Report schema](report.schema.json) describes `report --format json`.
- [Plugin guide](../README.md) covers installation, configuration and commands.
- [Implementation](../lib/) contains the current writers and calculations.

For an LLM or integration, use the schemas for field names and types and this
guide for their meaning. Treat unknown fields as extensions. Older records may
omit optional fields. Do not infer missing values. If implementation and schema
disagree, inspect the writer and tests and report the discrepancy before changing
the contract. Do not silently rewrite stored logs.

## Vocabulary

| Concept | Meaning |
| --- | --- |
| Session | A Codex session identified by `session`. A session can resume. |
| Turn | A prompt and its completion or interruption, linked by `turn` when available. |
| Event | A timestamped observation or historical inference. Supported names are `SessionStart`, `UserPromptSubmit`, `Stop`, `Interrupt` and `SessionEnd`. |
| Project | A local label derived from path mappings, a configured pattern, Git root or working directory. It is not a verified client identity. |
| Branch | A Git branch name observed at a live event or recovered from historical session-start metadata. It may change during a session. |
| Ticket | A single identifier inferred from a branch or, for live prompts when enabled, a submitted prompt. It is not a verified assignment. |
| Reference | A candidate work identifier found in user text, such as a GitHub PR or issue, Jira/Linear-style ID or Azure Boards ID. A reference is not proof of work. |
| Estimate | A duration calculated from event gaps. It can include processing, review and idle time. |
| Billable time | A human-approved quantity. The plugin does not establish or approve it. |

## Event contract

Read one JSON object per line. `ts` is an ISO timestamp with a time zone.
`source=live` and `quality=observed` describe hook observations.
`source=backfill` and `quality=inferred` describe reconstructed history.
Historical rollout formats may change. A historical `UserPromptSubmit` is
inferred from a task start. Missing session ends are never fabricated.

`branchSource=backfill-session-start` marks historical branch evidence.
An absent or null branch, ticket, model or turn means unknown. Live records may
include `repositoryRoot` only when configured. References contain `type`,
`id`, `source` and optionally `repository` for GitHub scope. Numeric IDs are
strings. Supported reference types are `ticket`, `github-pr`, `github-issue`
and `azure-work-item`. Unscoped numbers can be ambiguous.

Example synthetic event

```json
{"ts":"2026-01-05T12:00:00.000Z","event":"UserPromptSubmit","session":"example-session","turn":"example-turn","project":"Demo","ticket":"ABC-123","branch":"feature/ABC-123","model":null,"source":"live","quality":"observed","references":[{"type":"ticket","id":"ABC-123","source":"live-user"}]}
```

Live records are appended under `live/`. Backfill writes replaceable per-session
files under `history/`. Reports prefer live events when a session has any live
records. Matching historical metadata can enrich legacy live records without
adding historical time. Branch evidence from session start is less precise than
a live branch observation. Reference extraction occurs locally during collection
or backfill. The plugin stores identifiers and optional repository names, not
full prompts or URLs. Existing data remains if detection is later disabled.

## Report contract

Use `node bin/codex-timelog.mjs report --group project-reference --format json`
from the plugin root. Add inclusive `--from` and `--to` dates as needed.
JSON contains `range`, `group`, `totals`, `rows` and `warnings`. The CLI also
includes `hooks` status. Dates use `range.timeZone`. The schema describes JSON
output; CSV and Markdown are presentation formats.

Each row has `estimatedSeconds`, `sessions` and `quality`. Group-specific
fields include project, ticket, branch, date, model or reference. Project and
branch aliases may be applied in reports. Reference groups use `(unassigned)`
when no candidate exists and `(multiple candidates)` when several exist.
`candidates` lists the labels. A time slice appears once within its group.
Zero-duration rows can appear for events without a following eligible gap.

| Total | Meaning |
| --- | --- |
| `sessionSumEstimatedSeconds` | Sum of eligible session intervals. Concurrent sessions can overlap. |
| `unionEstimatedSeconds` | Union of those intervals across sessions, counting overlapping wall time once. |
| `observedTurnUnionSeconds` | Union of matched live prompt-to-stop or interrupt windows. Includes agent processing. |
| `boundedSessionUnionSeconds` | Union of observed session start/end envelopes, including idle time. Missing ends contribute no envelope. |
| `sessions` | Number of sessions represented in the selected report. |

The estimator sorts events within each session and assigns a positive gap to
the earlier event when it is below `breakThresholdSeconds` (default 1800).
Gaps at or above the threshold are excluded in full. `SessionEnd` and
`Interrupt` do not start time slices. No time is extrapolated after the last
event. Slices are split at local midnight. Rows sum session time and can exceed
the union total. Observed turn windows and bounded envelopes measure elapsed
time, including processing or idle time as applicable.

Quality flags include `estimated`, `missing-boundary`, `historical-inference`,
`branch-from-session-start`, `interrupted`, `missing-turn-id`,
`break-excluded` and `reference-candidate`. Flags can apply to a whole session.
Surface warnings and hook trust status to users. Review candidate references and
estimates before assigning or billing time. Never present a candidate as a
confirmed work item or an estimate as approved billable hours.

## Integration guidance

Consume the JSON report for calculations and use seconds as the unit. Do not
sum grouped rows to obtain the overlap-adjusted union. Preserve unknowns,
warnings and quality flags when transforming data. Treat project, branch,
repository and ticket labels as potentially sensitive. Do not request raw
prompts or transcripts to reconcile the report. If a mapping is ambiguous,
ask for review. Use the local CLI to regenerate reports after backfill.
