# Feature comparison

Reference [RemoteCTO/claude-code-timelog](https://github.com/RemoteCTO/claude-code-timelog), inspected at commit `063f0fd67d60a42c7e65e8428c1334c8e2e7352c`. Its README, hook, configuration, backfill, report engine, CLI, tests and Apache 2.0 license informed this independent implementation.

## Directly portable

| Capability | Codex Time Log |
| --- | --- |
| Daily JSONL and local configuration | UTC daily live files, separate per-session history files |
| Project and ticket detection | Configured path mappings and patterns, Git root and branch, working directory fallback |
| Break-aware event slices | Consecutive events, earlier event attribution, 1,800-second default threshold |
| Mid-session changes | Attribution follows each event's project and ticket |
| Reporting | Daily, timesheet, project, ticket, day and model views, filters, JSON and CLI |
| Tests and plugin workflows | Node test suite, bundled reporting and backfill skills |

## Adapted

| Capability | Codex behavior |
| --- | --- |
| Lifecycle | `SessionStart`, `UserPromptSubmit`, `Stop`, `Interrupt`, `SessionEnd` command hooks. Stop is a turn boundary. SessionEnd may arrive after idle, archive or normal shutdown. |
| Model | Read the hook's model field when present, and historical turn context when available. Unknown values remain unknown. |
| Project patterns | Match working directories and explicit mappings. No transcript scanning for tool paths. A parent launch may need a manual override. |
| Tickets | Branch metadata first, optionally extract only an ID from a live prompt. GitHub issue IDs require an explicit branch form or configured pattern. |
| Backfill | Read local Codex rollout metadata, infer turn starts from task events, and retain one replaceable file per session. Prefer live sessions. |
| Time totals | Split at local midnight and show union and per-session sums to expose concurrency. Include separate observed turn and bounded session windows. |
| Installation | Codex marketplace, plugin manifest and reviewed hooks. CLI and skills replace Claude slash commands. |

## Unavailable or intentionally omitted

- Codex hooks depend on client support, trust and local orchestration. Cloud threads, crashes and disabled hooks can leave gaps. Session termination is not a reliable measure of work completion.
- Rollout JSONL is an unstable internal format. Historical records do not reliably establish session termination, exact user submission time or personal labor. No synthetic end is added.
- Full prompts, assistant responses, tool output, source and transcript copies are omitted. Optional reference detection examines user messages locally during live collection and backfill, retaining only identifiers and optional repository scope.
- Tool path mining and automatic customer classification are omitted for privacy and attribution reliability. Configure project labels and types explicitly.
- The reference's rewrite of daily files during backfill is avoided. Separate history files preserve live logs. A session with any live data uses that data alone.
- No MCP server, remote synchronization, automatic billing approval or cloud publishing is included.

## Integration evidence

The [Codex hooks documentation](https://developers.openai.com/codex/hooks) describes common `session_id`, `cwd`, `model` and optional `transcript_path` inputs, turn IDs for prompt and stop, and the delayed `SessionEnd` lifecycle. Subagent hooks can share a parent session ID, so this plugin does not subscribe to subagent events. Hook input does not supply a reliable human labor timer.

The [plugin packaging guide](https://developers.openai.com/plugins/build/plugins) documents local marketplaces, the supported Codex compatibility manifest and bundled hooks. Local testing with Codex CLI 0.147.0 installed the plugin into an isolated home and listed all five hooks as untrusted with no hook errors. Trust and execution in a live desktop conversation remain client-dependent.

Historical inspection confirmed local `session_meta`, `turn_context` and `event_msg` record shapes on this machine. The parser accepts only selected metadata fields and skips unrecognized records. It uses the recorded Git branch when present and does not query today's branch for historical work.
