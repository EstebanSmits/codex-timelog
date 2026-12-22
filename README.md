# Codex Time Log

![Codex Time Log](plugins/codex-time-log/assets/time-log.png)

Local Codex plugin for engineering time estimates and timesheet review.

## Install from GitHub

After the marketplace changes are merged to `main`, run

```powershell
codex plugin marketplace add EstebanSmits/codex-timelog
codex plugin add codex-time-log@codex-time-log-local
```

Restart Codex or start a new conversation. Review the plugin hooks in **Settings → Hooks** or with `/hooks` before trusting them. Local execution and trusted hooks are required for live tracking.

Ask Codex to **set up Codex Time Log**, then request a report by project, branch, ticket or reference. Historical backfill is optional and runs locally. Estimates can include processing and idle time and require review before billing.

To refresh the Git-backed marketplace, run `codex plugin marketplace upgrade codex-time-log-local`, refresh the plugin installation and restart Codex. Review changed hooks if prompted.

See the [installation, configuration and reporting guide](plugins/codex-time-log/README.md), [interoperability guide](plugins/codex-time-log/docs/CONCEPTS.md), [feature comparison](plugins/codex-time-log/docs/feature-comparison.md), and [fictional sample report](plugins/codex-time-log/docs/sample-report.md).

Run `npm test` from this directory. No dependencies need to be installed.
