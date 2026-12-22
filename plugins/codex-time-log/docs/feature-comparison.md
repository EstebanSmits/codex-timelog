# Shared format integration

Codex Time Log uses the event and report contract in [SCHEMA.md](SCHEMA.md).
The shared report calculation and conformance fixtures are derived from
claude-code-timelog under Apache 2.0. See
[third-party notices](../THIRD_PARTY_NOTICES.md).

Codex-specific collection reads rollout provenance, resolves Git worktrees
to their main repositories and records only metadata. Historical branches
come from recorded session metadata. Unreadable compressed sessions are
listed in import-skipped.json and counted in import.json.

The shared reader can combine the Codex and Claude log directories. It
deduplicates event IDs, prefers history within its covered period and
calculates intervals across both tools. Project groups are applied at
report time. See [the integration guide](CONCEPTS.md).
