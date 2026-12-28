FROM node:22-alpine
WORKDIR /app
COPY services/worker/package.json ./services/worker/
RUN cd services/worker && npm install --omit=dev
COPY services/api/src ./services/api/src
COPY services/worker/src ./services/worker/src
RUN addgroup -S worker && adduser -S worker -G worker && chown -R worker:worker /app
USER worker
EXPOSE 4010
HEALTHCHECK --interval=20s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:4010/health || exit 1
CMD ["node", "services/worker/src/worker.mjs"]
