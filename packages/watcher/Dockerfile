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
# Idle gracefully when no owner is configured (demo instance): the watcher
# needs CLAWBACK_OWNER to do anything. Never bake a key into the image.
CMD ["sh", "-c", "if [ -z \"$CLAWBACK_OWNER\" ]; then echo 'clawback demo: set CLAWBACK_OWNER to watch an address; running idle.'; tail -f /dev/null; else exec node dist/cli.js watch; fi"]
