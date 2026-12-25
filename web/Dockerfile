# Built from the repository root: docker build -f web/Dockerfile .
FROM node:22-slim AS deps
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund

# Migrations and first data: needs the sources and every dependency.
FROM deps AS tools
COPY rules /app/rules
COPY web/ ./
RUN install -d -o node -g node /data
USER node
ENV STORAGE_DIR=/data
CMD ["node", "db/migrate.mjs"]

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY web/ ./
RUN npm run build

FROM node:22-slim AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 STORAGE_DIR=/data
RUN install -d -o node -g node /data
COPY --from=build /app/web/.next/standalone ./
COPY --from=build /app/web/.next/static ./.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
