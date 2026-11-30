FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src
COPY render-start.sh ./
RUN chmod +x ./render-start.sh
RUN npm install -D typescript && npx tsc -p tsconfig.json && npm prune --omit=dev
# Production instance (Render worker `clawback-watcher`, 30 Nov 2026):
# the agent key is injected at boot as the secret env var
# CLAWBACK_AGENT_KEY_JSON (see render-start.sh) — never baked into the
# image, never committed. Without it the service idles without revoke
# authority. CLAWBACK_OWNER selects the watched owner.
ENV CLAWBACK_REST=https://api-testnet.qore.host
ENV NODE_ENV=production
CMD ["sh", "./render-start.sh"]
