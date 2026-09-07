#!/bin/sh
# Entrypoint for the Argus FEE KEEPER.
#
# ---------------------------------------------------------------------------
# 🔴 THIS IS NOT THE SWEEPER. THE TWO ARE DIFFERENT PROGRAMS.
# ---------------------------------------------------------------------------
#   this file          -> tools/keeper/keeper.mjs   harvests LP fees, pays holders
#   keeper-entrypoint.sh -> tools/sweep.mjs         sells the tax accumulator,
#                                                   latches graduation
#
# They share an image because they share a runtime, and they share nothing else.
# The sweeper carries slippage parameters; this one does bookkeeping. Merging
# them would put a swap behind a cron, which is why they were split.
#
# The image's default CMD is the SWEEPER. Starting the fee keeper is therefore an
# explicit start command, and forgetting it is LOUD rather than silent: the
# sweeper refuses to boot without `tools/watch.config.json` or KEEPER_CONFIG_JSON,
# neither of which a fee-keeper service has any reason to set, so the mistake
# crash-loops with `FATAL: no launch list` instead of quietly running the wrong
# program. That property is the reason this is a second entrypoint and not a
# second image, and it is why nothing here tries to guess intent from variables.
#
# ---------------------------------------------------------------------------
# DRY RUN IS THE DEFAULT AND `--send` IS THE EXCEPTION.
# ---------------------------------------------------------------------------
# Nothing below adds `--send` unless FEE_KEEPER_SEND=1 AND a key source is
# named, and there is no env var whose value is passed through to the tool as a
# flag, so `--send` cannot be smuggled in as data. FEE_KEEPER_SEND=1 with no key
# is a refusal, not a quiet dry run: "armed but keyless" prints exactly what a
# dry run prints, and two states with one output is how an operator comes to
# believe a keeper is working when it is not.
#
# ---------------------------------------------------------------------------
# ONE RUN OR A LOOP, DECIDED BY WHETHER AN INTERVAL IS SET.
# ---------------------------------------------------------------------------
# keeper.mjs is single-shot by design. Unset FEE_KEEPER_INTERVAL and this script
# stays single-shot too, exiting with the keeper's own code so a scheduler
# (Railway cron, a systemd timer, a GitHub Actions schedule) can see 0, 1 or 2.
# That is the recommended shape, because the exit code is the monitoring check
# and under an external scheduler it reaches something that can alert for free.
#
# Set FEE_KEEPER_INTERVAL to a number of seconds and it loops instead, for a
# platform with no scheduler. In that shape the exit code reaches nobody, so the
# loop prints `FEE-KEEPER-RUN exit=N` every tick and `FEE-KEEPER-DEGRADED` after
# FEE_KEEPER_ALERT_AFTER consecutive incomplete runs. Alert on those strings.
#
# Full runbook: contracts-ark/FEE_KEEPER_HOSTING.md
set -eu

KEEPER="tools/keeper/keeper.mjs"
SEED="tools/keeper/pads.json"

# Everything this script says goes to stderr, so FEE_KEEPER_JSON=1 leaves stdout
# holding exactly one JSON document and nothing else.
say() { printf '%s\n' "$*" >&2; }

fatal() {
  say "FATAL: $*"
  exit 1
}

# A tuning value that reaches the tool as a flag argument must be digits and
# nothing else, or `FEE_KEEPER_GAS_BUDGET="100 --send"` would be an arming path.
require_uint() {
  case "$2" in
    '' | *[!0-9]*) fatal "$1 must be a non-negative integer, got: $2" ;;
  esac
}

say "Argus FEE KEEPER starting"
say "  program    ${KEEPER} - harvests LP fees with collect(), pays holders"
say "             with distribute(). This is NOT the sweeper (tools/sweep.mjs),"
say "             which sells the tax accumulator; that one is keeper-entrypoint.sh."

# Relative paths, so the same script works at WORKDIR /app in the image and from
# contracts-ark/ under a systemd unit. Say which of those is wrong rather than
# letting node report a bare ENOENT.
[ -f "$KEEPER" ] || fatal "no $KEEPER under $(pwd). Run this from contracts-ark/ (or set WorkingDirectory)."

# Every option is a variable, and the command line is built here rather than
# forwarded, which is what makes `--send` unsmuggleable. That means an argument
# typed into a start command would be DISCARDED, so say so instead of ignoring
# it: a field that reads `... --holders` and does nothing is the same silence
# this whole entrypoint exists to remove.
if [ "$#" -gt 0 ]; then
  fatal "this entrypoint takes no arguments, and got: $*
       Every option is a FEE_KEEPER_ variable so that --send cannot arrive as
       data. See contracts-ark/FEE_KEEPER_HOSTING.md §3 for the full list.
       Refusing rather than discarding them, because a start command that reads
       as configured and is not is exactly what this program exists to avoid."
fi

# ---------------------------------------------------------------------------
# THE ENDPOINT
# ---------------------------------------------------------------------------
# Checked here rather than left to the tool, because a missing ARC_RPC_URL is
# exit 2 on every pass forever: in loop mode that is an error printed hourly for
# eternity, which is indistinguishable from a keeper that works until somebody
# reads the logs.
if [ -z "${ARC_RPC_URL:-}" ]; then
  fatal "ARC_RPC_URL is not set. The keeper cannot read the chain without it, and
       looping over that error is worse than not starting. See contracts-ark/.env.example."
fi
# Host only. A keyed endpoint carries its credential in the path.
say "  rpc        $(printf '%s' "$ARC_RPC_URL" | sed -E 's#(https?://[^/]+).*#\1#')"

# ---------------------------------------------------------------------------
# THE SEED FILE, WHICH IS THE ROOT OF TRUST
# ---------------------------------------------------------------------------
# 🔴 A pad deployed by an address not in pads.json's `deployers` is INVISIBLE to
# this keeper, silently, with a clean report and exit 0. The file is baked in at
# build time, so adding the new deploy's deployer would otherwise be a rebuild.
# This makes it a variable edit, the same way KEEPER_CONFIG_JSON does for the
# sweeper's launch list.
#
# Validated before it replaces anything: a malformed override that fell through
# to the baked-in seed would be exactly the silent omission above.
if [ -n "${ARC_KEEPER_PADS_JSON:-}" ]; then
  printf '%s' "$ARC_KEEPER_PADS_JSON" >/tmp/pads.candidate.json
  if node -e '
      const fs = require("fs");
      const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (!Array.isArray(j.deployers) || j.deployers.length === 0) {
        throw new Error("`deployers` must be a non-empty array; it is the root of trust");
      }
      // `pads` MAY be empty - it is only a cache - but it must be present:
      // keeper.mjs reads `seed.pads.length` when it prints the seed, with no
      // guard, so an omitted key is a stack trace at exit 1 rather than a
      // refusal that names the field.
      if (!Array.isArray(j.pads)) {
        throw new Error("`pads` must be an array; it may be empty, but it must be there");
      }
      process.stderr.write(`  seed       REPLACED from ARC_KEEPER_PADS_JSON: ${j.deployers.length} deployer(s), ${(j.pads || []).length} cached pad(s)\n`);
    ' /tmp/pads.candidate.json; then
    mv /tmp/pads.candidate.json "$SEED"
  else
    rm -f /tmp/pads.candidate.json
    fatal "ARC_KEEPER_PADS_JSON is not a usable seed document (see the error above).
       Refusing to start rather than falling back to the baked-in seed, because a
       pad whose deployer is not listed is invisible to this keeper and says so
       with a clean report."
  fi
else
  say "  seed       ${SEED} as baked into the image"
  say "             🔴 the new deploy's DEPLOYER must be in its \`deployers\` list or"
  say "             its pads are invisible here. Set ARC_KEEPER_PADS_JSON to change it"
  say "             without a rebuild. See FEE_KEEPER_HOSTING.md."
fi

# ---------------------------------------------------------------------------
# STATE, WHICH MUST SURVIVE A RESTART
# ---------------------------------------------------------------------------
# ARC_KEEPER_STATE is keeper.mjs's own variable and keeps its own name. The
# container default is a volume path because on an ephemeral filesystem every
# run repays the cold start: the deployer nonce walk, plus paging a token's
# whole Transfer history at 10,000 blocks a request when --holders is on.
#
# A missing volume is a COST, not a correctness problem, so it warns and runs.
# Refusing here would turn a slow keeper into a stopped one.
ARC_KEEPER_STATE="${ARC_KEEPER_STATE:-/data/keeper-state.json}"
STATE_DIR=$(dirname "$ARC_KEEPER_STATE")
if mkdir -p "$STATE_DIR" 2>/dev/null && [ -w "$STATE_DIR" ]; then
  # Same device as / means nothing is mounted there, whatever the path suggests.
  STATE_DEV=$(stat -c %d "$STATE_DIR" 2>/dev/null || echo "")
  ROOT_DEV=$(stat -c %d / 2>/dev/null || echo "")
  if [ -n "$STATE_DEV" ] && [ "$STATE_DEV" = "$ROOT_DEV" ]; then
    say "  state      ${ARC_KEEPER_STATE}"
    say "             ⚠ ${STATE_DIR} is on the same filesystem as /, so no volume is"
    say "             mounted there. State will NOT survive a restart and every run"
    say "             will repay the cold start. Mount a volume at ${STATE_DIR}."
  else
    say "  state      ${ARC_KEEPER_STATE} (on its own volume)"
  fi
else
  say "  state      ⚠ cannot write ${STATE_DIR}; falling back to the tool's default"
  say "             inside the image, which is ephemeral. Every run repays the cold start."
  ARC_KEEPER_STATE=""
fi

# ---------------------------------------------------------------------------
# THE COMMAND
# ---------------------------------------------------------------------------
set -- "$KEEPER"
if [ -n "$ARC_KEEPER_STATE" ]; then
  export ARC_KEEPER_STATE
fi

if [ "${FEE_KEEPER_JSON:-0}" = "1" ]; then
  set -- "$@" --json
fi

# Off by default. A cold holder scan pages a token's whole Transfer history, and
# on Arc today there is nothing to distribute: both live launches report
# `tracker == address(0)`. Turn it on when a launch ships with dividendBps > 0.
if [ "${FEE_KEEPER_HOLDERS:-0}" = "1" ]; then
  set -- "$@" --holders
fi

if [ -n "${FEE_KEEPER_GAS_BUDGET:-}" ]; then
  require_uint FEE_KEEPER_GAS_BUDGET "$FEE_KEEPER_GAS_BUDGET"
  set -- "$@" --gas-budget "$FEE_KEEPER_GAS_BUDGET"
fi
if [ -n "${FEE_KEEPER_MAX_IDLE:-}" ]; then
  require_uint FEE_KEEPER_MAX_IDLE "$FEE_KEEPER_MAX_IDLE"
  set -- "$@" --max-idle "$FEE_KEEPER_MAX_IDLE"
fi
if [ -n "${FEE_KEEPER_MIN_PAYOUT_MULTIPLE:-}" ]; then
  require_uint FEE_KEEPER_MIN_PAYOUT_MULTIPLE "$FEE_KEEPER_MIN_PAYOUT_MULTIPLE"
  set -- "$@" --min-payout-multiple "$FEE_KEEPER_MIN_PAYOUT_MULTIPLE"
fi

# Arming. FEE_KEEPER_* rather than the sweeper's KEEPER_* on purpose: a Railway
# project-level shared variable named KEEPER_SEND would otherwise arm both
# services at once, and only one of them is allowed to sell anything.
if [ "${FEE_KEEPER_SEND:-0}" = "1" ]; then
  if [ -n "${FEE_KEEPER_KEY_ENV:-}" ]; then
    set -- "$@" --send --key "$FEE_KEEPER_KEY_ENV"
    say "  mode       SENDING, signing from \$${FEE_KEEPER_KEY_ENV}"
  elif [ -n "${FEE_KEEPER_ACCOUNT:-}" ]; then
    set -- "$@" --send --account "$FEE_KEEPER_ACCOUNT"
    say "  mode       SENDING, signing from keystore ${FEE_KEEPER_ACCOUNT}"
  else
    fatal "FEE_KEEPER_SEND=1 but no key source.
       Set FEE_KEEPER_KEY_ENV to the NAME of the variable holding the key (for
       example FEE_KEEPER_KEY_ENV=ARC_KEEPER_KEY, with ARC_KEEPER_KEY set
       separately), or FEE_KEEPER_ACCOUNT for a cast keystore.
       Refusing to start: a keeper you believe is armed must not dry-run."
  fi
else
  say "  mode       DRY RUN. Reads the chain, prints what it would do, sends nothing."
  say "             Set FEE_KEEPER_SEND=1 and a key source to arm it."
fi

# KEEPER_CONFIG_JSON is the sweeper's launch list. Its presence is not evidence
# of a mistake - a Railway project can share variables across services - so this
# is a note and not a refusal.
if [ -n "${KEEPER_CONFIG_JSON:-}" ]; then
  say "  note       KEEPER_CONFIG_JSON is set. That is the SWEEPER's launch list and"
  say "             is ignored here; this program reads ${SEED}."
fi

say "  command    node $*"

# ---------------------------------------------------------------------------
# RUN
# ---------------------------------------------------------------------------
# `if node ...` rather than `node ...; rc=$?`, because under `set -e` the second
# form exits at the node call and the exit-code handling below never runs. The
# whole point of this section is that 0, 1 and 2 mean different things.
run_keeper() {
  if node "$@"; then RC=0; else RC=$?; fi
}

if [ -z "${FEE_KEEPER_INTERVAL:-}" ]; then
  say "  schedule   ONE RUN, then exit with the keeper's own code. An external"
  say "             scheduler decides the cadence and sees 0 / 1 / 2."
  say ""
  run_keeper "$@"
  say "FEE-KEEPER-RUN exit=${RC}"
  exit "$RC"
fi

require_uint FEE_KEEPER_INTERVAL "$FEE_KEEPER_INTERVAL"
[ "$FEE_KEEPER_INTERVAL" -gt 0 ] || fatal "FEE_KEEPER_INTERVAL must be greater than 0 seconds, or unset for a single run."
ALERT_AFTER="${FEE_KEEPER_ALERT_AFTER:-3}"
require_uint FEE_KEEPER_ALERT_AFTER "$ALERT_AFTER"

say "  schedule   LOOP every ${FEE_KEEPER_INTERVAL}s. Nothing outside this container sees"
say "             the exit code in this shape, so alert on FEE-KEEPER-DEGRADED."
say ""

TERMINATE=0
trap 'TERMINATE=1' TERM INT
CONSECUTIVE=0

while :; do
  run_keeper "$@"

  # Exit 2 is bad usage and never self-heals: a wrong flag or a missing key is
  # the same wrong on the next tick. Exiting makes it visible on any platform,
  # where an hourly error line is not.
  if [ "$RC" = "2" ]; then
    say "FEE-KEEPER-RUN exit=2 BAD USAGE. This will not fix itself; stopping so it is visible."
    exit 2
  fi

  if [ "$RC" = "0" ]; then
    CONSECUTIVE=0
    say "FEE-KEEPER-RUN exit=0 ok"
  else
    CONSECUTIVE=$((CONSECUTIVE + 1))
    # Exit 1 is "could not measure", which is usually the endpoint and usually
    # transient, so it does not stop the loop. It must still be countable.
    say "FEE-KEEPER-RUN exit=${RC} INCOMPLETE consecutive=${CONSECUTIVE}"
    if [ "$CONSECUTIVE" -ge "$ALERT_AFTER" ]; then
      say "FEE-KEEPER-DEGRADED consecutive=${CONSECUTIVE} - the keeper has not completed a run in ${CONSECUTIVE} attempts."
    fi
  fi

  if [ "$TERMINATE" = "1" ]; then break; fi

  # Backgrounded so a TERM interrupts the wait instead of being held for up to a
  # whole interval, which is what stops a container cleanly.
  sleep "$FEE_KEEPER_INTERVAL" &
  SLEEP_PID=$!
  if wait "$SLEEP_PID"; then :; else :; fi
  if [ "$TERMINATE" = "1" ]; then
    kill "$SLEEP_PID" 2>/dev/null || true
    break
  fi
done

say "FEE-KEEPER-STOPPED on signal."
exit 0
