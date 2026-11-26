FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
  && npm cache clean --force

COPY src ./src
COPY config.example.json ./

RUN mkdir -p /app/.data && chown -R node:node /app

USER node

EXPOSE 7000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:7000/health >/dev/null || exit 1

CMD ["node", "src/index.js"]
