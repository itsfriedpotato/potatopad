# Agent notes (Portal 9 integration branch)

Rules for coding agents (Claude Code, Codex) working on this branch. Read before writing anything.

## Session log

- **Never modify the root `SESSION_LOG.md` again** (M, 2026-10-06): no edits, no appends, no pointer lines. Every
  change to it made PR #144 conflict, and GitHub then runs no CI on that PR.
- Log every session in **`docs/portal9/SESSION_LOG.md`**. Earlier entries stay in the root file, unchanged.
- `make ci` enforces it (`session-log`, its first target, in `contracts-portal9/Makefile`): it fails when the root
  `SESSION_LOG.md` at HEAD or in the working tree is not byte-identical to its content at `97536097` (blob
  `90ece721`). It checks content, not history, so merges, squashes and GitHub's PR merge ref are covered.
