FROM node:22-alpine AS base
WORKDIR /app
COPY services/api/package.json ./
RUN npm install --omit=dev
COPY services/api/src ./src
RUN addgroup -S appgroup && adduser -S appuser -G appgroup && chown -R appuser:appgroup /app
USER appuser
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "src/server.mjs"]
