# Codex Time Log

Local Codex activity tracking and shared time reports for Codex and Claude Code.
The event and report contract is [SCHEMA.md](docs/SCHEMA.md). See the
[integration guide](docs/CONCEPTS.md) for configuration and limitations.

## Install

After this version is available in the GitHub marketplace repository:

~~~powershell
codex plugin marketplace add EstebanSmits/codex-timelog
codex plugin add codex-time-log@codex-time-log-local
~~~

For a local checkout, use `codex plugin marketplace add PATH_TO_CHECKOUT`.
Restart Codex, review the plugin hooks in Settings → Hooks or /hooks, and
trust them if appropriate. Live tracking requires local execution and trusted
hooks. Check `status` before relying on coverage.

## Reports

From the plugin directory:

~~~powershell
node bin/codex-timelog.mjs status
node bin/codex-timelog.mjs backfill
node bin/codex-timelog.mjs backfill --import
node bin/codex-timelog.mjs report --from 2026-11-25 --to 2026-12-20 --format json
node bin/codex-timelog.mjs report --period week --group timesheet --format csv
node bin/codex-timelog.mjs report --period month --group project-branch
~~~

Backfill previews by default. Import reads retained .jsonl and .jsonl.zst
rollouts and writes shared events and import.json to the configured log
directory. It lists unreadable files and writes import-skipped.json.
Date bounds select whole sessions. Repeat imports replace their history files.

Node 20+ remains supported for uncompressed logs. For compressed logs,
use Node 22.15+ with built-in zstd, or install a `zstd` executable on PATH.
Without a decoder, compressed files are counted as skipped and reports warn.
No npm dependency is required.

## Shared data

The default Codex directory is `~/.codex/timelog-shared`. Set
`CODEX_TIMELOG_DIR` to override it. Put `config.json` there, using
[config.example.json](config.example.json) as a starting point. To include
Claude Code, add its absolute log directory to `logDirs`. Use
`groups.json` in the Codex log directory to group repositories for both
tools. See [the integration guide](docs/CONCEPTS.md).

The default gap limit is 900 seconds, inclusive. Set
`breakThresholdSeconds` to override it. Reports calculate attention,
window, agent, concurrent, autonomous and elapsed time from merged events.
Review warnings and sensitivity. These are estimates and do not establish
approved billable labor.

## Existing Codex logs

Version 1 logs in `~/.codex/timelog` remain untouched. Version 2 writes
to the separate shared directory. Backfill available rollouts first. To
preview a copy of legacy live records, run

~~~powershell
node bin/migrate-live.mjs --source "$HOME\.codex\timelog" --destination "$HOME\.codex\timelog-shared" --backup "$HOME\.codex\timelog-legacy-backup"
~~~

After reviewing the plan and approving the copy, repeat with `--apply`.
The backup must be a new directory. Original files are never modified.
Legacy prompts lack provenance, so converted prompts are marked
automated/inferred. Review their coverage. History takes precedence where
it covers the same session. Recheck hook trust after installing the update.

## Period deposits

~~~powershell
node bin/deposit-timesheet.mjs --cadence weekly --destination ABSOLUTE_DIRECTORY
node bin/deposit-timesheet.mjs --cadence monthly --destination ABSOLUTE_DIRECTORY
~~~

Deposits contain shared JSON reports plus optional contributor metadata.
Weekly and monthly periods overlap, so do not add both sets of totals.
Existing matching files are preserved. Legacy report files are not replaced.
The exporter refuses to deposit an empty report. Configure and backfill the
shared log before resuming scheduled deposits after upgrading.

## Development and notices

Run `npm test` from the repository root. The unchanged shared conformance
fixtures verify totals, rows and sensitivity. See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
[Apache-2.0](licenses/Apache-2.0.txt) for the shared implementation and
fixtures. Codex-specific code is MIT licensed.
