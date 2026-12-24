# 1. Build the frontend and the server.
FROM node:22-alpine AS build
WORKDIR /app
# Only the manifests first, so npm ci is cached until a dependency changes.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY shared shared
COPY server server
COPY web web
RUN npm run build

# 2. Install only what the server needs at runtime.
FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# npm creates server/node_modules only on version conflicts; mkdir keeps the COPY below valid.
RUN npm ci --omit=dev --workspace=server && mkdir -p server/node_modules

# 3. The final image has no build tools and no source code.
FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY server/package.json server/
COPY server/migrations server/migrations
COPY --from=dependencies /app/node_modules node_modules
COPY --from=dependencies /app/server/node_modules server/node_modules
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/dist/index.js"]
