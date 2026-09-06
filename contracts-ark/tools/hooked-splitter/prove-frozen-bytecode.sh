#!/usr/bin/env bash
# 🔴 REPLACED. Use `audit-frozen-bytecode.sh` in this directory.
#
# `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-7: this script exited 1 with
# "CONTROL FAILED" when run from the very commit it certifies. Its hook half
# compared against `HEAD`, so once `HEAD` IS the rework commit the splitter
# control compares the splitter to itself and fails. A check that only passes
# when run from a commit that predates the thing it is checking is not a check.
# It also hashed the current `out/` without building it, which is the one
# consumer in this repo actually exposed to the poisoned-artifact window the
# audit's §1.3 measured.
#
# The replacement builds every side it compares - including the current one,
# which the audit's own version of it did not - in separate worktrees with their
# own `out/`, and fires two positive controls that MOVE the bytecode.
#
# This file is kept, rather than deleted, because `ARGUS_V4_HOOKED_LINE_REPORT.md`
# and the rework reports cite it by name. It forwards rather than lying.
set -u
echo "prove-frozen-bytecode.sh is REPLACED (audit finding F-7)." >&2
echo "Run instead:  bash tools/hooked-splitter/audit-frozen-bytecode.sh" >&2
exec bash "$(dirname "$0")/audit-frozen-bytecode.sh" "$@"
