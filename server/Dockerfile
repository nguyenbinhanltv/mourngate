# The small server for messages and counts of players: docs/deployment.md, section 8. Node runs the TypeScript as it is,
# so there is nothing to install and nothing to build. From the root of the repository:
#   docker build -f server/Dockerfile -t mourngate-server-local .
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server/*.ts server/
COPY src/contracts/server.ts src/contracts/
# The one place that is written to. In the cluster a volume stands here.
RUN mkdir /data && chown 101:101 /data
ENV NODE_ENV=production DATA=/data PORT=8080
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/api/healthz || exit 1
# The heap is kept small, because the command of the owner runs beside the service within the same 128 MB.
CMD ["node", "--max-old-space-size=48", "server/main.ts"]
