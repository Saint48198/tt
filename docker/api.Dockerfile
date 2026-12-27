FROM node:24-bookworm-slim AS build
WORKDIR /workspace
ENV CI=true NX_DAEMON=false NX_ISOLATE_PLUGINS=false HUSKY=0
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY nx.json tsconfig.base.json ./
COPY shared/ shared/
COPY api/ api/
RUN ./node_modules/.bin/nx run api:build:production
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libimage-exiftool-perl which \
    && rm -rf /var/lib/apt/lists/*
# The GPX route calls both "exiftool" and its absolute Homebrew path.
RUN mkdir -p /opt/homebrew/bin && ln -s /usr/bin/exiftool /opt/homebrew/bin/exiftool
WORKDIR /app
COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/dist/api/ ./
COPY tools/*.html ./tools/
RUN mkdir -p /app/api/uploads/avatars && chown -R node:node /app/api/uploads
USER node
ENV NODE_ENV=production PORT=3001
RUN node -e "require('sharp'); require('heic-decode'); require('bcrypt'); require('pg')" && which exiftool
EXPOSE 3001
CMD ["node", "main.js"]
