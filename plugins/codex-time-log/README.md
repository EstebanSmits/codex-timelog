# Codex Time Log

Track local Codex activity and review estimated engineering time across projects and tickets. Requires Node.js 20 or newer, Git for repository detection, and a local Codex client that supports plugin hooks. No network service or npm dependencies are used.

For integrations and LLMs, start with the bundled [interoperability guide](docs/CONCEPTS.md). It defines the vocabulary, attribution rules and limitations alongside the [event schema](docs/event.schema.json) and [JSON report schema](docs/report.schema.json).

## Install from GitHub

```powershell
codex plugin marketplace add EstebanSmits/codex-timelog
codex plugin add codex-time-log@codex-time-log-local
codex plugin list
```

Restart Codex or start a new conversation and review the hooks as described below. The GitHub marketplace reads the repository's default branch. To test an unmerged branch, add the marketplace with `--ref BRANCH_NAME`.

## Install from a local checkout

From the repository root in PowerShell run

```powershell
codex plugin marketplace add PATH_TO_CHECKOUT
codex plugin add codex-time-log@codex-time-log-local
codex plugin list
```

Alternatively, open the local marketplace in the desktop Plugins directory after adding it, then install Codex Time Log. Restart or open a new Codex conversation after installation. Review the bundled hooks with `/hooks` in the CLI or **Review hooks** / **Settings > Hooks** in the desktop app. Trust the definitions only after reviewing the commands and scripts. Changed scripts require another review. Hooks can be disabled by client or administrator policy. Local command hooks require local orchestration and are unavailable in cloud-orchestrated threads that support only managed MCP hooks.

The repository marketplace points to `plugins/codex-time-log`. For changes, refresh the local installation and restart the client. A new version may be needed to replace an existing cached installation. To remove it, use `codex plugin remove codex-time-log@codex-time-log-local` and optionally `codex plugin marketplace remove codex-time-log-local`. Removing the plugin leaves local logs intact.

After a prompt, run the CLI status command below and check the `live` directory under the reported location. If nothing appears, check hook trust, Node on the client's PATH, enabled state and hook errors. Hook failures emit a generic warning and allow the turn to continue. The isolated installation test verified marketplace discovery and installation with Codex CLI 0.147.0. Actual trusted desktop hook execution needs verification in your client.

Reports and `status` now query the local Codex app-server for hook trust. Reports warn when hooks need review, are disabled or cannot be checked, including when historical data is available. If no live events exist, reports also flag that gap. The check requires a local Codex CLI and reflects the current working directory. It cannot verify a hook actually executed.

## Initial setup

Ask Codex to **set up Codex Time Log**, or run

```powershell
node $Cli init
```

This read-only scan shows the earliest and latest retained rollout dates, usable sessions, existing imports, live sessions, ticket, branch and prompt reference coverage, and hook trust. It recommends a date-bounded preview command. Review the preview before running it again with `--import`. Use `init --format json` for machine-readable results. The scan can take several seconds on large histories.

Dates reflect usable local rollout metadata in the configured time zone. Already-live sessions are preserved and excluded from historical time imports. A date range can contain gaps. Reference candidates can come from recorded branches and user messages.

## Reports and exports

Set `$Plugin` to the plugin directory in the checkout or installed cache. For example

```powershell
$Plugin = Join-Path (Get-Location) 'plugins/codex-time-log'
$Cli = Join-Path $Plugin 'bin\codex-timelog.mjs'
node $Cli status
node $Cli report --period today
node $Cli report --period week --group project
node $Cli report --period month --group timesheet
node $Cli report --period week --group project-branch
node $Cli report --period month --group project-reference
node $Cli report --period week --branch 'feature/reporting' --group session
node $Cli report --ticket ABC-123 --group session
node $Cli report --period week --group model
node $Cli report --from 2026-01-01 --to 2026-01-31 --group day
node $Cli report --uncertain --group session
node $Cli report --period last-month --group timesheet --format markdown --out timesheet.md
node $Cli report --period last-month --format csv --out timesheet.csv
node $Cli report --period week --format json
```

The CLI also accepts `--project NAME` and `--model NAME`. Project, ticket and model filters are case-insensitive. Branch names match exactly. Dates are inclusive in the configured time zone. Weeks start Monday. Current periods run through today. With no options the configured default period is used. Output files must be new. CSV warnings go to stderr. The plugin includes skills for natural-language requests.

For billable review, use `--group session` and inspect session IDs, project, ticket and quality flags. Add `--uncertain` to focus on sessions with missing boundaries or turn IDs, interruptions, excluded breaks or historical inference. Compare the estimates with your own records before approving hours. The plugin does not record human-confirmed billable hours.

## What the numbers mean

- **Bounded session envelopes** are elapsed wall-clock time between observed start/end pairs, including idle time. Missing ends are never invented. Their union counts simultaneous sessions once.
- **Estimated time** uses consecutive events within each session. A positive gap strictly below the break threshold is assigned to the earlier event's project and ticket. A gap at or above the threshold is excluded in full. Session end and interruption do not start new slices. There is no extrapolation after the last event.
- **Observed turn windows** use live prompt and stop/interruption timestamps with matching turn IDs. They include agent processing and tool time, and can overlap. They do not measure personal labor. Historical turn starts are inferred and excluded from this metric.
- **Human-confirmed billable time** requires independent review and approval. No estimate here constitutes that confirmation.

Rows sum session intervals, so concurrent projects can each include the same wall-clock minute. The union total counts that minute once without assigning it to a particular project. Session sums and union totals answer different questions. Times are split at local midnight using the configured time zone, including daylight-saving changes. Reports use flat project/ticket rows, so project totals are never added to ticket subrows.

## Configuration and privacy

By default data and configuration live under `~/.codex/timelog` on all platforms. Set `CODEX_TIMELOG_DIR` to an absolute path to change the directory for both hooks and CLI. On Windows set it in the environment that launches Codex and your terminal. Copy `config.example.json` to `config.json` in that directory and edit it. The optional `logDirectory` redirects data after configuration is read from the default or environment-selected directory. The environment variable takes precedence.

```json
{
  "enabled": true,
  "timeZone": "America/Chicago",
  "breakThresholdSeconds": 1800,
  "defaultPeriod": "week",
  "projectMappings": [
    { "path": "D:\\work\\demo", "project": "Demo" }
  ],
  "projectPattern": "work/(?:active/)?([^/]+)",
  "ticketPatterns": ["\\b([A-Z][A-Z0-9]+-[0-9]+)\\b", "(#[0-9]+)"],
  "projectTypes": { "Demo": "client", "Ops": "internal" },
  "sessionOverrides": { "example-session-id": { "project": "Demo", "ticket": "ABC-123" } },
  "exportNames": { "Demo": "Client A" },
  "exportBranches": { "feature/reporting": "Branch A" },
  "privacy": { "promptTicketDetection": true, "storeRepositoryRoot": false, "storeBranch": true }
}
```

The longest matching mapping wins, followed by the optional path pattern's first capture group, Git root basename, then working directory basename. The path pattern applies to the working directory, with separators normalized to `/`. A parent-directory launch cannot reveal the active project automatically. Use mappings or a session override when needed. No client identity is inferred from source code. Project type is explicit and otherwise unknown. Ticket detection prefers a Git branch ID, including `issue/123` or `gh-123` for GitHub, then optionally extracts a matching ID from the submitted prompt. A custom `#123` pattern is opt-in because bare numbers can be ambiguous. Only IDs in the supported `ABC-123` or `#123` form are retained.

Session overrides apply at report time to the entire session. Export names replace project names in every report. Configure aliases before exporting sensitive data. Project names, ticket IDs, model names, session IDs and optional repository roots can still be sensitive. Logs are plaintext local files. Restrict access using your OS permissions and exclude the directory from shared backups if appropriate.

The `branch` field records the current Git branch at each live event. Use `--group branch` or `--group project-branch` for branch totals. Ticket IDs are extracted separately, including `ABC-123`, `issue/123` and `gh-123` branch forms. Branch names can contain confidential information. Set `privacy.storeBranch` to false to stop storing names, or map names to aliases in `exportBranches` before sharing reports. Existing records are retained when storage is disabled.

Live JSONL records contain timestamps, event names, session/turn IDs, project, ticket, model and source/quality metadata. Repository roots are stored only if explicitly enabled. Prompt text is examined in memory for a ticket when enabled and discarded. Tool outputs, source code, credentials, full prompts and transcripts are never written by the plugin. There are no network calls. Git commands read local repository metadata. Set `enabled` to `false` to stop live collection, or disable the plugin/hooks. Set `privacy.promptTicketDetection` to `false` to disable prompt inspection. Historical imports are explicit and remain available when live tracking is disabled.

The repository ignores JSONL, CSV, logs, private `config.json` and `reports/`. Keep private exports outside the repository, especially Markdown and JSON files, which can contain sensitive metadata.

## Historical backfill

```powershell
node $Cli backfill --from 2026-01-01 --to 2026-01-31
node $Cli backfill --from 2026-01-01 --to 2026-01-31 --import
```

The default is a read-only preview. The command searches `CODEX_HOME/sessions` and `archived_sessions`, or `~/.codex` when `CODEX_HOME` is unset. It reads rollout JSONL for session metadata, turn context, timestamps and reference identifiers in user messages. It does not copy messages. Date bounds select sessions with an event in the range and import the whole selected session to preserve boundaries. Historical Git metadata and model may be missing. Rollout formats are not stable, and some clients or deleted sessions have no accessible local rollout.

Imports write one replaceable metadata file per session. Repeating an import does not add duplicate events. If any live record exists for a session, reporting prefers the entire live session and ignores its historical file. This conservative rule can omit earlier history for a resumed session. Backfill never rewrites live logs. It cannot reconstruct reliable session ends or human work time.

## Reference candidates

The `reference` and `project-reference` groups show GitHub PR and issue links, Jira and Linear-style IDs, and Azure Boards `AB#123` references found in user prompts. Historical matches are cached during backfill so reports read local metadata only. A match is a candidate, and can refer to unrelated work. Multiple candidates share one row to avoid double counting. Unqualified PR and issue numbers have no repository scope. Review the candidates before assigning billable time.

Set `privacy.referenceDetection` to false to disable reference extraction and `privacy.historicalReferenceDetection` to false to disable historical extraction only. Existing cached identifiers remain on disk. GitHub repository names are retained for scoped links; use `exportReferenceRepositories` to map `owner/repo` to an alias in reports. Complete URLs and prompt text are not stored.

To populate branches on older records, rerun backfill with `--import` after previewing. For legacy live records, backfill can retain recorded session-start branch and ticket evidence in a historical metadata file. Reports use that evidence only where the live record predates branch collection. The `branch-from-session-start` quality flag indicates the branch may have changed later. Missing branch evidence remains unknown. No historical time is added to live sessions.

## Development

Run `npm test` from the repository root. Run `node plugins/codex-time-log/scripts/sample.mjs` to regenerate the fictional sample on stdout. See the [feature comparison](docs/feature-comparison.md) for integration details and reference attribution.

This implementation was written independently under the repository's MIT license. It draws architectural inspiration from [RemoteCTO/claude-code-timelog](https://github.com/RemoteCTO/claude-code-timelog), licensed Apache 2.0. No reference source files were copied. The original license and copyright in that project remain with their respective owners.
