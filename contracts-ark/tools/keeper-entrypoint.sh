#!/bin/sh
# Entrypoint for the Ark SWEEPER service (tools/sweep.mjs).
#
# 🔴 NOT THE FEE KEEPER. The other program in this image is
# /app/fee-keeper-entrypoint.sh, which runs tools/keeper/keeper.mjs: it harvests
# LP fees and pays holders, carries no slippage parameter, and is scheduled
# rather than looped. This one sells the tax accumulator and latches graduation.
# If you are here because a log said "Ark SWEEPER starting" when you expected
# fees to be harvested, you want the other start command. Runbook:
# contracts-ark/FEE_KEEPER_HOSTING.md
#
# Its whole job is to decide whether to pass --send, and to REFUSE rather than
# quietly dry-run when someone believes the keeper is armed and it is not. A
# keeper that silently watches is the exact failure this service exists to
# prevent, so it must never be the outcome of a missing variable.
set -eu

INTERVAL="${KEEPER_INTERVAL:-300}"
CONFIG="${KEEPER_CONFIG:-tools/watch.config.json}"

# The program is named in the first line so a log answers "which one is this"
# without anyone having to read a Dockerfile.
echo "Ark SWEEPER starting"
echo "  program    tools/sweep.mjs - sells the tax accumulator, latches graduation."
echo "             NOT the fee keeper; that is /app/fee-keeper-entrypoint.sh."
echo "  interval   ${INTERVAL}s"
echo "  config     ${CONFIG}"
# Host only. ARC_RPC_URL can carry an API key and must never reach a log.
if [ -n "${ARC_RPC_URL:-}" ]; then
  echo "  rpc        $(printf '%s' "$ARC_RPC_URL" | sed -E 's#(https?://[^/]+).*#\1#')"
else
  echo "  rpc        NOT SET - falling back to public endpoints, which rate-limit hard"
fi

# A config passed as JSON in a variable, so the launch list can change without a
# rebuild. Written to a path the tool already understands rather than teaching
# the tool a new input.
if [ -n "${KEEPER_CONFIG_JSON:-}" ]; then
  echo "$KEEPER_CONFIG_JSON" > /app/tools/watch.config.json
  CONFIG=tools/watch.config.json
  echo "  config     replaced from KEEPER_CONFIG_JSON"
fi

if [ ! -f "$CONFIG" ]; then
  echo "FATAL: no launch list at $CONFIG."
  echo "Set KEEPER_CONFIG_JSON to a JSON document with a \"tokens\" array, or"
  echo "point KEEPER_CONFIG at a file. Exiting rather than looping over nothing."
  exit 1
fi

SEND=""
if [ "${KEEPER_SEND:-0}" = "1" ]; then
  # Armed. Require a key source explicitly: --send with no signer would fail on
  # every pass, and a keeper that logs an error every five minutes forever is
  # indistinguishable from one that is working until someone reads the logs.
  if [ -n "${KEEPER_KEY_ENV:-}" ]; then
    SEND="--send --key ${KEEPER_KEY_ENV}"
    echo "  mode       SENDING, signing from \$${KEEPER_KEY_ENV}"
  elif [ -n "${KEEPER_ACCOUNT:-}" ]; then
    SEND="--send --account ${KEEPER_ACCOUNT}"
    echo "  mode       SENDING, signing from keystore ${KEEPER_ACCOUNT}"
  else
    echo "FATAL: KEEPER_SEND=1 but no key source."
    echo "Set KEEPER_KEY_ENV to the NAME of the variable holding the key"
    echo "(for example KEEPER_KEY_ENV=ARK_KEEPER_KEY, with ARK_KEEPER_KEY set"
    echo "separately), or KEEPER_ACCOUNT for a cast keystore."
    echo "Refusing to start: a keeper you believe is armed must not dry-run."
    exit 1
  fi
else
  echo "  mode       DRY RUN. Reads the chain, prints what it would do, sends nothing."
  echo "             Set KEEPER_SEND=1 and a key source to arm it."
fi

# Narrow what an ARMED keeper may broadcast. Arming is otherwise all-or-nothing,
# and the cranks are not equally consequential: bond() sets a bool for a fraction
# of a cent, while swapBack() sells the tax accumulator. KEEPER_ONLY=bond arms
# migration without also handing the container standing permission to sell.
#
# Unset means all cranks, which is the pre-existing behaviour and stays the
# default so nobody's armed keeper quietly stops working after an upgrade.
ONLY=""
if [ -n "${KEEPER_ONLY:-}" ]; then
  ONLY="--only ${KEEPER_ONLY}"
  echo "  scope      ONLY ${KEEPER_ONLY} may be broadcast; everything else is reported only"
else
  echo "  scope      every crank this keeper judges worth calling"
fi

# exec so signals reach node directly and Railway can stop the service cleanly.
# shellcheck disable=SC2086
exec node tools/sweep.mjs --loop --interval "$INTERVAL" --config "$CONFIG" $ONLY $SEND
