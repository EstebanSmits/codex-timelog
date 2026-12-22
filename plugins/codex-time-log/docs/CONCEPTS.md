# Integration guide

The canonical contract is [SCHEMA.md](SCHEMA.md), copied from
claude-code-timelog. Its event names, report measures, overlap rules and
conformance numbers govern this implementation. The unchanged shared fixtures
are in [conformance](../conformance/README.md). See
[third-party notices](../THIRD_PARTY_NOTICES.md).

## Combining tools

Set `logDirs` in the Codex configuration to the absolute path of the Claude
Time Log directory, for example `C:\Users\YOUR_NAME\.claude\timelog`.
The report reads both directories, deduplicates copied IDs and calculates
intervals together. Never add independently calculated tool totals.

Events contain repository names. Put a `groups.json` file in the Codex shared
log directory to group repositories under projects at report time. For
example `{"Shop":["app","web"]}`. The same grouping applies to both tools.

## Interpretation

Human inputs are classified from recorded provenance and message content.
Unmarked older messages are inferred. Task starts alone never create inputs.
Historical activity is derived from recorded work and measured tool spans.
Gaps without evidence are not filled across the break limit. The default
limit is 900 seconds, inclusive. Live hooks cannot observe continuous
activity between hook calls.

Attention, window and agent time answer different questions. Review
`warnings`, `sources` and `sensitivity` in every JSON report. A missing
hook or unreadable rollout means coverage may be incomplete. These measures
do not establish approved billable time.

No prompt text or tool output is written to event logs. Repository names,
branch names, ticket IDs and local log files can still be sensitive.
