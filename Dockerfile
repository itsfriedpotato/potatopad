# Poor-keeper worker — the Give-the-Poor tier keeper (web/scripts/poor-keeper.mts).
# Runs as a long-lived Railway worker. See web/scripts/POOR_KEEPER_STANDUP.md.
#
# This Dockerfile builds the poor-keeper service ONLY. The live web service
# (potatopad) has Root Directory = web and never sees this repo-root file, so it
# keeps using its normal Nixpacks/Next build untouched.
FROM node:22-slim

# better-sqlite3 ships linux-x64 prebuilds, but keep a toolchain available in
# case it has to compile from source.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app/web

# The keeper lives in web/ and imports web/lib/*, so it needs web's full deps
# (viem, better-sqlite3, tsx). Copy the web workspace and install.
COPY web/ ./
RUN npm ci

# Ephemeral DB dir so the DRY_RUN rehearsal can boot with no volume attached.
# For production (DRY_RUN=0) mount a persistent Railway volume at /data so the
# cursors + pushed/synced bookkeeping survive restarts.
RUN mkdir -p /data

CMD ["npx", "tsx", "scripts/poor-keeper.mts"]
