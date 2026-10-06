FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
COPY abi ./abi
COPY migrations ./migrations
# Operator commands that must run where the state volume is mounted: the offline preflight,
# the H17 lane resume and the H22 quarantine clear (all keyless; only src/ imports), and the
# read-only probes. Other scripts/ files need dev or test dependencies and stay out.
COPY scripts/handoff-check.ts scripts/lane-resume.ts scripts/registry-quarantine.ts scripts/probe.ts scripts/finality-probe.ts ./scripts/
RUN mkdir /state && chown node:node /state
USER node
CMD ["node", "src/processes/crank.ts"]
