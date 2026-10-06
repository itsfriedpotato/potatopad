FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
COPY abi ./abi
COPY migrations ./migrations
RUN mkdir /state && chown node:node /state
USER node
CMD ["node", "src/processes/crank.ts"]
