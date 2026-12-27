FROM node:24-bookworm-slim AS build
WORKDIR /workspace
ENV CI=true NX_DAEMON=false NX_ISOLATE_PLUGINS=false HUSKY=0
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY nx.json tsconfig.base.json ./
COPY shared/ shared/
COPY frontend-app/ frontend-app/
COPY frontend-admin/ frontend-admin/
RUN ./node_modules/.bin/nx run-many -t build -p frontend-app frontend-admin --configuration=production --parallel=1
RUN grep -F '<base href="/admin/"' dist/frontend-admin/browser/index.html > /dev/null

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY docker/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/dist/frontend-app/browser/ /srv/web/
COPY --from=build /workspace/dist/frontend-admin/browser/ /srv/web/admin/
EXPOSE 8080
