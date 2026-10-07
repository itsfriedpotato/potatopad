FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
COPY abi ./abi
COPY migrations ./migrations
# Operator commands that must run where the state volume is mounted: the offline preflight,
# the H17 lane resume and the H22 quarantine clear (all keyless; only src/ imports), and the
# read-only probes; the H-2 reorg-loop alert clear and the F-5 store backup and restore (2026-10-07),
# the read-only cutover comparison (cutover-compare.ts, CUTOVER_RUNBOOK),
# and help.ts, which every one of them imports for --help. Other scripts/ files need dev or test
# dependencies and stay out.
COPY scripts/help.ts scripts/handoff-check.ts scripts/lane-resume.ts scripts/registry-quarantine.ts scripts/reorg-alert-clear.ts scripts/store-backup.ts scripts/store-restore.ts scripts/probe.ts scripts/finality-probe.ts scripts/cutover-compare.ts ./scripts/
RUN mkdir /state && chown node:node /state
USER node
CMD ["node", "src/processes/crank.ts"]
