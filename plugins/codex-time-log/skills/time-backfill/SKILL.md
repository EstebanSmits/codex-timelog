---
name: time-backfill
description: Preview or import local Codex rollouts into the shared time log format.
---

Run the bundled bin/codex-timelog.mjs backfill with Node.js. Preview by
default and use --import only when the user requests an import. Optional
--from and --to select sessions by date. Read docs/SCHEMA.md for the contract.

Report files_found, files_read, files_skipped and each skipped file. Compressed
sessions need Node 22.15+ built-in zstd or a zstd executable on PATH.
Never change legacy live logs. Explain the separate backup and copy plan in
the README before using migrate-live.mjs with --apply.
