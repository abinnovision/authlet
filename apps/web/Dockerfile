# This dockerfile is used to build the image for the web frontend (Vite + nginx).
# NOTE: It must be executed with the root of the project as Docker context.

# Build arguments
ARG node_version
ARG build_version
ARG build_commit

FROM node:${node_version}-alpine AS builder

ENV NODE_OPTIONS="--max-old-space-size=4096"

ARG build_version
ARG build_commit

RUN apk update && apk add --no-cache libc6-compat

WORKDIR /app

# Copy the pruned workspace files
COPY .gitignore .yarnrc.yml ./
COPY out/web/json/ ./
COPY out/web/yarn.lock ./
COPY apps/web/.env.example ./apps/web/

# Install dependencies
RUN corepack enable && yarn install --immutable

# Copy source files
COPY out/web/full/ ./

# Set build environment variables
ENV BUILD_VERSION=${build_version}
ENV BUILD_COMMIT=${build_commit}
ENV NODE_ENV=production

# Build the Vite application
RUN yarn turbo build --filter=@internal/app-web

FROM nginxinc/nginx-unprivileged:alpine AS runner

ARG build_version
ARG build_commit

LABEL org.opencontainers.image.version="${build_version}"
LABEL org.opencontainers.image.revision="${build_commit}"

USER root

RUN cat > /etc/nginx/nginx.conf <<'NGINXEOF'
worker_processes auto;
error_log /var/log/nginx/error.log warn;
pid /tmp/nginx.pid;

events {
    worker_connections 1024;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;

    log_format main '$remote_addr - $remote_user [$time_local] "$request" '
                    '$status $body_bytes_sent "$http_referer" '
                    '"$http_user_agent"';

    access_log /var/log/nginx/access.log main;

    sendfile on;
    tcp_nopush on;
    tcp_nodelay on;
    keepalive_timeout 65;
    types_hash_max_size 2048;
    client_max_body_size 10M;

    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 6;
    gzip_types text/plain text/css text/xml text/javascript
               application/json application/javascript application/xml+rss
               font/truetype font/opentype
               application/vnd.ms-fontobject image/svg+xml;

    server {
        listen 8080;
        server_name _;
        root /usr/share/nginx/html;
        index index.html;

        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "SAMEORIGIN" always;
        add_header X-XSS-Protection "1; mode=block" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;

        location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
            expires 1y;
            add_header Cache-Control "public, immutable";
        }

        location /api/healthz {
            access_log off;
            return 200 "healthy\n";
            add_header Content-Type text/plain;
        }

        location / {
            try_files $uri $uri/ /index.html;
            add_header Cache-Control "no-cache, no-store, must-revalidate";
        }
    }
}
NGINXEOF

COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
RUN chown -R 101:101 /usr/share/nginx/html

RUN apk add --no-cache nodejs

COPY --from=builder /app/node_modules/@import-meta-env/cli/bin/import-meta-env.js /usr/local/bin/import-meta-env.js
COPY --from=builder /app/apps/web/.env.example /app/.env.example

RUN cat > /docker-entrypoint.sh <<'ENTRYEOF'
#!/bin/sh
set -e
cd /usr/share/nginx/html
node /usr/local/bin/import-meta-env.js -x /app/.env.example -p ./index.html
exec nginx -g "daemon off;"
ENTRYEOF

RUN chmod +x /docker-entrypoint.sh

USER 101
EXPOSE 8080
STOPSIGNAL SIGQUIT
ENTRYPOINT ["/docker-entrypoint.sh"]
