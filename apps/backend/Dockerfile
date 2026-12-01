# This dockerfile is used to build the image for the backend.
# NOTE: It must be executed with the root of the project as Docker context.

# Build arguments
ARG node_version
ARG build_version
ARG build_commit

# Takes the pruned workspace from the 'out/<>' folder to install dependencies.
FROM node:${node_version}-alpine AS installer

ENV NODE_OPTIONS="--max-old-space-size=4096"

RUN apk update
RUN apk add --no-cache libc6-compat

WORKDIR /app

# Copy the pruned workspace files
COPY .gitignore .yarnrc.yml ./
COPY out/backend/json/ ./
COPY out/backend/yarn.lock ./

RUN corepack enable && yarn install --immutable

COPY out/backend/full/ ./

# This will build the backend and all its dependencies.
RUN yarn turbo build --filter=@internal/app-backend

# Install production dependencies but keep drizzle-kit for migrations
RUN yarn workspaces focus @internal/app-backend --production && \
    DRIZZLE_VERSION=$(node -p "require('./apps/backend/package.json').devDependencies['drizzle-kit']") && \
    yarn workspace @internal/app-backend add drizzle-kit@$DRIZZLE_VERSION

# Remove all unnecessary files which are not needed for the runtime.
RUN rm -rf .yarn .yarnrc.yml || true && \
    find . -type d -name .turbo -exec rm -rf {} + || true && \
    find . -type d -path '*/.cache/turbo' -exec rm -rf {} + || true

# Final image which runs the application.
FROM node:${node_version}-alpine AS runner

# Re-declare build arguments for this stage
ARG build_version
ARG build_commit

WORKDIR /app

COPY --from=installer --chown=node:node /app .

# Copy and setup migration script
COPY apps/backend/migrate.sh /usr/local/bin/migrate.sh
RUN chmod +x /usr/local/bin/migrate.sh

# Use an user with a non-root UID/GID to run the application.
USER node
ENV NODE_ENV=production
ENV PORT=3010
ENV BUILD_VERSION=${build_version}
ENV BUILD_COMMIT=${build_commit}

EXPOSE 3010

CMD ["sh", "-c", "node apps/backend/dist/main.js"]
