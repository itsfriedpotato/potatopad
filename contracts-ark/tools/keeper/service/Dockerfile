FROM node:24-bookworm-slim
WORKDIR /app/contracts-ark/tools/keeper/service
COPY contracts-ark/tools/keeper/service/package.json contracts-ark/tools/keeper/service/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
WORKDIR /app
COPY contracts-ark/tools ./contracts-ark/tools
WORKDIR /app/contracts-ark
USER node
CMD ["node", "tools/keeper/service/main.mjs", "planner"]
