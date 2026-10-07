# Agent notes (Portal 9 integration branch)

Rules for coding agents (Claude Code, Codex) working on this branch. Read before writing anything.

## Session log

- **Never modify the root `SESSION_LOG.md` again** (M, 2026-10-06): no edits, no appends, no pointer lines. Every
  change to it made PR #144 conflict, and GitHub then runs no CI on that PR.
- Log every session in **`docs/portal9/SESSION_LOG.md`**. Earlier entries stay in the root file, unchanged.
- `make ci` enforces it (`session-log` target in `contracts-portal9/Makefile`): it fails when a commit after
  `97536097` on this branch's own line touches the root `SESSION_LOG.md`.
