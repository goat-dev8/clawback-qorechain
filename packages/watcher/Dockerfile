FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src
RUN npm install -D typescript && npx tsc -p tsconfig.json && npm prune --omit=dev
# Demo instance: read-only by default. An operator may mount an agent key at
# /app/data/keys/agent.json to enable revokes on that instance. Never bake a
# key into the image.
ENV CLAWBACK_REST=https://api-testnet.qore.host
ENV NODE_ENV=production
CMD ["node", "dist/cli.js", "watch"]
