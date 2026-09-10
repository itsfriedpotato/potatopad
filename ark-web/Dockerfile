# The Argus launchpad site, on Railway.
#
# THE BUILD CONTEXT IS THIS DIRECTORY AND MUST STAY THAT WAY. One level up sits
# `contracts-ark/.wallet-fleet.json`, which holds real private keys, and
# `contracts-ark/.env`, which holds the deployer key and a keyed RPC URL. A
# context rooted at the repo would put both inside the image's reach. Nothing in
# a web deployment has any business reading that directory, so the isolation is
# structural rather than a rule in a .dockerignore: `railway up` from here
# uploads only this directory, and a relative COPY cannot climb out of it.
#
# The one thing that DOES cross that line is `npm test`, which runs
# ../contracts-ark/tools/tools.test.mjs. Tests do not run in this image and must
# not start to - that would be the change that quietly widens the context.

FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# `next build` reads NEXT_PUBLIC_* at build time and inlines them. ARC_RPC_URL is
# deliberately NOT one of those: it carries an API key, so it is read at request
# time on the server and never reaches the browser bundle. See lib/rpc.ts, which
# exists because that distinction was got wrong once.
RUN npm run build

FROM node:22-slim AS run
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.js ./next.config.js

# 🔴 SOURCE, FOR THE KEEPER SERVICE, AND ONE IMAGE SERVES BOTH.
#
# The PnL keeper is `tools/pnl-keeper/index.ts`, it imports `@/lib/*`, and it
# runs under tsx rather than being compiled. None of those three files is needed
# by `next start`, so this block is pure weight for the WEB service - about a
# megabyte of TypeScript - and it is paid deliberately, because the alternative
# is a second Dockerfile that drifts from this one.
#
# Railway runs them as two services off the same image, differing only in their
# start command:
#
#   web     npx next start -p ${PORT:-3100} -H 0.0.0.0      (the CMD below)
#   keeper  npx tsx tools/pnl-keeper/index.ts --loop 300     (railway.keeper.json)
#
# `tsconfig.json` is here for the `@/*` path alias. Without it tsx resolves
# nothing and the keeper dies on its first import, which looks like a missing
# module rather than a missing config.
#
# 🔴 `tsx` MOVED FROM devDependencies TO dependencies FOR THIS. The deps stage
# runs `npm ci --omit=dev`, so a dev-only tsx is simply absent here and
# `npx tsx` would try to FETCH it at container start - a keeper that needs the
# npm registry to be up before it can index a chain.
COPY --from=build /app/tools ./tools
COPY --from=build /app/lib ./lib
COPY --from=build /app/tsconfig.json ./tsconfig.json

# `public/` is 32MB, 26MB of which is the vendored TradingView charting library.
# It is copied whole rather than pruned because AdvancedChart loads it from
# /charting_library at runtime on the Arc token pages, and a partial copy fails
# as a chart that silently never appears rather than as a build error.

# Railway injects PORT. The fallback matches the dev server so a local
# `docker run` with no PORT lands where the rest of the tooling expects.
COPY --from=build /app/tools/container-entrypoint.sh /app/container-entrypoint.sh
# 🔴 STRIP CR AT BUILD TIME, BECAUSE .gitattributes IS NOT ENOUGH ON ITS OWN.
# `*.sh text eol=lf` is in .gitattributes and the file STILL came back CRLF on a
# Windows working tree - 82 of 82 lines - after being fixed once. A shebang of
# "#!/bin/sh" makes the kernel hunt for an interpreter named "/bin/sh" and
# the container dies with "no such file or directory", naming the SCRIPT rather
# than the shebang, which sends the reader to the COPY above instead.
#
# The image is the last place that can be sure, so it makes sure. This costs one
# sed and removes an entire class of "works on my machine" from the deploy.
RUN sed -i 's/$//' /app/container-entrypoint.sh && chmod +x /app/container-entrypoint.sh

EXPOSE 3100
# The entrypoint reads SERVICE_ROLE and becomes either the website or the PnL
# keeper. See tools/container-entrypoint.sh for why that is a variable rather
# than a second railway config file.
CMD ["/app/container-entrypoint.sh"]
