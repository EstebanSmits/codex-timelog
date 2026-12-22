# Shared format test

Fictional events from two tools, and the report they must
give. Any tool that reads `timelog.event/1` can test
against them. The numbers in `expected.json` were worked
out by hand, not copied from a program.

Read `logs/claude-code` and `logs/codex` together, with
the settings in `expected.json`. Totals, tools, rows
and sensitivity must match exactly. Warning texts may differ,
but the two marked cases need a warning.

All times are in Chicago, on 7 and 8 December 2026.

| Case | Must happen |
|------|-------------|
| `claude-a-fork` starts with a copy of `claude-a` | Same `id`: counted once, in either file order. Both sessions still have a last event at 09:04 |
| Live prompt at 09:00:01 | Dropped: history covers it |
| Live end at 09:13 | Kept: after the history ends |
| Subagent `claude-a.agent-1`, 09:05 | Agent time, no input, no extra session |
| Claude Code and Codex both work, 09:05-09:12 | Counted once in the totals |
| Codex turn, 09:05-09:24 | Whole turn counts, because it has activity events |
| Inputs at 09:10 and 09:26 | 16 minutes: a break, but not at a 30-minute limit |
| Scheduled prompt at 10:30 | Agent time, not an input |
| Codex turn, 11:00-11:20, no activity events | Not counted. **Warn** |
| Prompt at 09:05 names issue 7 and pull request 8 | Time goes to `#7`. **Warn** |
| Inputs at 23:55 and 00:10 | Exactly 15 minutes: counted, and split at midnight |
| `app` and `web` are in group `Shop` | One project, two repositories |
