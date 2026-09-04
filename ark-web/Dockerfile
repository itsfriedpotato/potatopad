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

# `public/` is 32MB, 26MB of which is the vendored TradingView charting library.
# It is copied whole rather than pruned because AdvancedChart loads it from
# /charting_library at runtime on the Arc token pages, and a partial copy fails
# as a chart that silently never appears rather than as a build error.

# Railway injects PORT. The fallback matches the dev server so a local
# `docker run` with no PORT lands where the rest of the tooling expects.
EXPOSE 3100
CMD ["sh", "-c", "npx next start -p ${PORT:-3100} -H 0.0.0.0"]
