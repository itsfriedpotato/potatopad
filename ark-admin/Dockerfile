# The Argus admin panel, on Railway. A separate service from the website.
#
# 🔴 THE BUILD CONTEXT IS THIS DIRECTORY AND MUST STAY THAT WAY, and it matters
# more here than it does for the site. One level up sits
# `contracts-ark/.wallet-fleet.json`, which holds real private keys, and
# `contracts-ark/.env`, which holds the deployer key and a keyed RPC URL. A
# context rooted at the repo would put both inside the image's reach.
#
# This panel is INTERNET FACING AND PASSWORD GATED, so the cost of a mistake is
# higher than next door: the whole security argument for the panel is that
# whatever gets through the password can read but cannot move money. An image
# carrying the deployer key would destroy that argument silently, without
# changing a line of application code. The isolation is structural rather than a
# rule in a .dockerignore: `railway up` from here uploads only this directory,
# and a relative COPY cannot climb out of it.
#
# The panel holds NO private key of its own either. It prepares transactions for
# the operator to sign in the Safe. See lib/types.ts.

FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
# No NEXT_PUBLIC_* is read at build time on purpose: every secret this service
# takes is a server-side read at request time. Nothing to inline.
RUN npm run build

FROM node:22-slim AS run
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.js ./next.config.js

EXPOSE 3400
CMD ["npx", "next", "start", "-p", "3400", "-H", "0.0.0.0"]
