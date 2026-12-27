# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/console/package.json apps/console/package.json
COPY packages/sdk-node/package.json packages/sdk-node/package.json
COPY examples/nest-product/package.json examples/nest-product/package.json
RUN npm ci
COPY apps/api/ apps/api/
COPY apps/console/ apps/console/
COPY docs/ docs/
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/console/package.json apps/console/package.json
COPY packages/sdk-node/package.json packages/sdk-node/package.json
COPY examples/nest-product/package.json examples/nest-product/package.json
RUN npm ci --omit=dev && npm cache clean --force && mkdir -p /app/.data && chown node:node /app/.data
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/console/dist apps/console/dist
COPY --from=build /app/docs docs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","apps/api/dist/main.js"]
