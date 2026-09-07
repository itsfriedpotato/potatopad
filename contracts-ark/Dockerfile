# The Ark keeper, as a long-running Railway service.
#
# It cranks the four permissionless calls that make a tax token behave like one:
# swapBack(), dispatch(), collect() and distributeDividend(). Nothing calls them
# on their own, and until something does, tax accrues as tokens inside the token
# and LP fees accrue inside the position. Nothing is lost, but from outside it
# looks like a plain token with an invisible sink. That failure is already on
# record elsewhere in this monorepo, where a keeper was written and never run.
#
# ---------------------------------------------------------------------------
# 🔴 THIS IMAGE HOLDS TWO PROGRAMS AND THE DEFAULT COMMAND IS THE SWEEPER.
# ---------------------------------------------------------------------------
#   /app/keeper-entrypoint.sh      tools/sweep.mjs         THE DEFAULT CMD.
#                                  sells the tax accumulator, latches graduation
#   /app/fee-keeper-entrypoint.sh  tools/keeper/keeper.mjs harvests LP fees,
#                                  pays holders. Runbook: FEE_KEEPER_HOSTING.md
#
# They share an image because they share a runtime - node plus cast - and they
# share nothing else. Merging them would put a slippage parameter behind a cron,
# which is why they were split in the first place.
#
# STARTING THE FEE KEEPER IS AN EXPLICIT START COMMAND, and forgetting it is
# LOUD rather than silent. The sweeper cannot boot without a launch list at
# tools/watch.config.json or in KEEPER_CONFIG_JSON, and a fee-keeper service has
# no reason to set either, so the mistake crash-loops with `FATAL: no launch
# list` instead of quietly running the wrong program on the right schedule. That
# is why this is one image with two entrypoints and not two images: the
# structural guarantee already exists and a second Dockerfile would only give
# the two copies of these layers somewhere to drift apart.
#
# SHIPS IN DRY-RUN. There is no --send in the default command and no signing key
# in this image. It reads the chain, decides what it WOULD do, and prints it.
# To arm it, set KEEPER_SEND=1 and provide a key through Railway's own variables
# (see below). That split is deliberate: a container that can move money the
# moment it boots is a container nobody can safely redeploy.
FROM node:22-slim

# cast, from Foundry, is how sweep.mjs signs. Only needed once KEEPER_SEND=1,
# but installed here so arming the keeper is a variable change and not a rebuild.
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN curl -L https://foundry.paradigm.xyz | bash \
  && /root/.foundry/bin/foundryup
ENV PATH="/root/.foundry/bin:${PATH}"

WORKDIR /app

# The tools only. No contracts, no tests, and above all no .wallet-fleet.json:
# see .dockerignore, which excludes it explicitly rather than by pattern.
COPY tools/ ./tools/

# Loop interval in seconds. 300 is a starting point, not a tuned value: the
# right cadence depends on how fast tax accrues, which depends on volume that
# does not exist yet. The keeper prints what it would have done each pass, so
# the first week of logs is what tells you the real number.
ENV KEEPER_INTERVAL=300

# The launch list. Baked as a path rather than a file so it can be replaced with
# a Railway variable holding JSON, or a volume, without rebuilding.
ENV KEEPER_CONFIG=tools/watch.config.json

# ARC_RPC_URL is NOT set here. Set it in Railway. The public endpoints are the
# fallback and they rate-limit hard: a keeper polling them every 5 minutes will
# spend most of its life being throttled.

# --send is added ONLY when KEEPER_SEND=1 (sweeper) or FEE_KEEPER_SEND=1 (fee
# keeper) and a key source is configured, and both entrypoints refuse to pass
# --send without one rather than silently dry-running a keeper someone believes
# is armed. The two use different variable names on purpose: a Railway
# project-level KEEPER_SEND would otherwise arm both services at once, and only
# one of them is allowed to sell anything.
COPY tools/keeper-entrypoint.sh /app/keeper-entrypoint.sh
COPY tools/fee-keeper-entrypoint.sh /app/fee-keeper-entrypoint.sh
COPY tools/container-entrypoint.sh /app/container-entrypoint.sh
RUN chmod +x /app/keeper-entrypoint.sh /app/fee-keeper-entrypoint.sh /app/container-entrypoint.sh

# The SWEEPER. The fee keeper is started with an explicit start command of
# /app/fee-keeper-entrypoint.sh - see FEE_KEEPER_HOSTING.md. The default is not
# a judgement about which matters more; it is the pre-existing behaviour, and
# changing it would silently repoint every service already built from this file.
# The role is chosen by KEEPER_ROLE, not by a per-service start command set
# outside this repository. See tools/container-entrypoint.sh for why.
CMD ["/app/container-entrypoint.sh"]
