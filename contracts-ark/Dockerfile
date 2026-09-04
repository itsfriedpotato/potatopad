# The Ark keeper, as a long-running Railway service.
#
# It cranks the four permissionless calls that make a tax token behave like one:
# swapBack(), dispatch(), collect() and distributeDividend(). Nothing calls them
# on their own, and until something does, tax accrues as tokens inside the token
# and LP fees accrue inside the position. Nothing is lost, but from outside it
# looks like a plain token with an invisible sink. That failure is already on
# record elsewhere in this monorepo, where a keeper was written and never run.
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

# --send is added ONLY when KEEPER_SEND=1 and a key source is configured, and the
# entrypoint refuses to pass --send without one rather than silently dry-running
# a keeper someone believes is armed.
COPY tools/keeper-entrypoint.sh /app/keeper-entrypoint.sh
RUN chmod +x /app/keeper-entrypoint.sh

CMD ["/app/keeper-entrypoint.sh"]
