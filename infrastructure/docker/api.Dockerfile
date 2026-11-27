# Build from repo root: docker build -f infrastructure/docker/api.Dockerfile -t aureva-api .
FROM node:20-alpine AS build
WORKDIR /repo
COPY package*.json tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm ci --workspace @aureva/shared --workspace @aureva/api --include-workspace-root=false
RUN npm run build -w @aureva/shared && npx -w @aureva/api prisma generate && npm run build -w @aureva/api

FROM node:20-alpine
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo /repo
EXPOSE 4000
# Apply migrations, then start
CMD ["sh", "-c", "npx -w @aureva/api prisma migrate deploy && node apps/api/dist/main.js"]
