#!/bin/sh
# Which keeper this container is, decided by a VARIABLE rather than by a start
# command set in a dashboard.
#
# 🔴 WHY THIS EXISTS. Two services run from this one image and they are different
# programs: `ark-keeper` runs `tools/sweep.mjs` (the v3 sweeper) and `fee-keeper`
# runs `tools/keeper/keeper.mjs` (the fee distributor, and the only one that
# knows the v4 hooked line). The Dockerfile can carry exactly one CMD, so the
# second service depended on a per-service "custom start command" - a setting
# that lives outside the repository, that nothing here can assert, and that
# cannot be reviewed.
#
# It was set, and the fee-keeper service still produced NOT ONE LINE of runtime
# output across two successful builds while reporting Online. Whatever the cause,
# the failure mode is the one worth designing against: a keeper that is not
# running looks exactly like a keeper with nothing to do, and the money it was
# meant to move simply sits there. On the hooked line that is a token's entire
# creator, burn and dividend stream.
#
# So the role is now in the image, in git, and visible in a log line before
# anything else happens.
set -eu

ROLE="${KEEPER_ROLE:-sweeper}"

case "$ROLE" in
  fee)
    echo "container: KEEPER_ROLE=fee -> /app/fee-keeper-entrypoint.sh" >&2
    exec /app/fee-keeper-entrypoint.sh
    ;;
  sweeper)
    echo "container: KEEPER_ROLE=sweeper -> /app/keeper-entrypoint.sh" >&2
    exec /app/keeper-entrypoint.sh
    ;;
  *)
    # Refused rather than defaulted. A typo that silently ran the other keeper
    # would arm the wrong cranks against the wrong line.
    echo "FATAL: KEEPER_ROLE must be 'fee' or 'sweeper', got: $ROLE" >&2
    exit 1
    ;;
esac
