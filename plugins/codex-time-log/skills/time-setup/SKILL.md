---
name: time-setup
description: Set up Codex Time Log and inspect available historical backfill dates, hook trust, and tracking readiness.
---

Run the bundled `bin/codex-timelog.mjs init` with Node.js, using the absolute path two directories above this skill directory. The command is read-only and scans local rollout metadata.

Explain the earliest and latest available dates, usable sessions, already imported sessions, live sessions, branch and ticket coverage, and unreadable files. Highlight hook trust or disabled tracking warnings. If hooks need review, direct the user to Settings > Hooks or /hooks.

Offer the displayed backfill preview command. Run an import only when the user requests it. Explain that retained rollouts determine the available range, reference candidates can come from recorded branches or user messages, and historical durations are estimates. Do not reproduce conversation text.
