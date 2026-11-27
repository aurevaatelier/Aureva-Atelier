# API container (portable alternative to Render's native Node runtime).
# Build from the repo root:  docker build -f infrastructure/docker/api.Dockerfile -t aureva-api .
FROM node:24-alpine AS build
# Prisma's query engine needs OpenSSL, which Alpine does not ship by default.
RUN apk add --no-cache openssl
WORKDIR /repo
COPY package*.json tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm ci --workspace @aureva/shared --workspace @aureva/api --include-workspace-root=false
RUN npm run build -w @aureva/shared && npx -w @aureva/api prisma generate && npm run build -w @aureva/api

FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo /repo
# Run as the unprivileged "node" user that the official image provides.
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD wget -qO- "http://127.0.0.1:${PORT:-4000}/api/v1/health/live" > /dev/null || exit 1
# Migrations are applied by the platform's pre-deploy step (render.yaml), not on every start:
# several replicas starting at once must not race to migrate.
CMD ["node", "apps/api/dist/main.js"]
