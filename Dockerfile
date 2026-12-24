# syntax=docker/dockerfile:1
# The Shepod images, built from the same commit:
#   docker build --target core  -t ghcr.io/jbwittner/shepod-core:dev .
#   docker build --target agent -t ghcr.io/jbwittner/shepod-agent:dev .
ARG NODE_IMAGE=node:24-trixie-slim

# ---------- Build: the whole workspace, then one self-contained folder per image ----------
FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /src

# Dependencies first, so that a source change does not reinstall them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/common/package.json packages/common/
COPY packages/core/package.json packages/core/
COPY packages/agent/package.json packages/agent/
COPY packages/front/package.json packages/front/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages ./packages
RUN pnpm build
# The version an agent shows in the front end: the CI gives the one it publishes. Without it, the image
# is a local one, and its version ends with -dev.
ARG VERSION=
RUN version="${VERSION:-$(node -p "require('./packages/agent/package.json').version")-dev}" \
 && pnpm --recursive --filter "./packages/*" exec npm pkg set "version=${version}" \
 && pnpm --filter @jbwittner/shepod-core deploy --prod /out/core \
 && pnpm --filter @jbwittner/shepod-agent deploy --prod /out/agent

# ---------- Core: API, agents' WebSocket, built front end. No SDK. ----------
FROM ${NODE_IMAGE} AS core
# git reads the configuration repository, over HTTPS only.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    SHEPOD_STATIC_DIR=/app/front
WORKDIR /app
COPY LICENSE ./
COPY --from=build /out/core ./
COPY --from=build /src/packages/front/build ./front
# Numeric (node, uid 1000): Kubernetes' runAsNonRoot can only check a numeric user.
USER 1000:1000
# 8080: front end and API. 8081: agents' WebSocket.
EXPOSE 8080 8081
CMD ["node", "dist/main.js"]

# ---------- Agent base image ----------
# Contract, stable across minor versions: user node (uid 1000), HOME=/home/node as the agent's disk,
# secrets in environment variables, port 8082, entry point shepod-agent, git and sudo installed, and
# the codex command, only to log in: the Codex of the agent itself, so that both have one version.
# To extend it: FROM this image, USER root, install your tools, then USER 1000:1000 (numeric, so that
# Kubernetes' runAsNonRoot can check it).
FROM ${NODE_IMAGE} AS agent
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git sudo \
 && rm -rf /var/lib/apt/lists/* \
 && echo "node ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/node \
 && chmod 0440 /etc/sudoers.d/node
COPY --from=build /out/agent /opt/shepod-agent
COPY LICENSE /opt/shepod-agent/
RUN chmod +x /opt/shepod-agent/dist/main.js \
 && ln -s /opt/shepod-agent/dist/main.js /usr/local/bin/shepod-agent \
 && ln -s /opt/shepod-agent/node_modules/@openai/codex/bin/codex.js /usr/local/bin/codex
ENV NODE_ENV=production \
    HOME=/home/node
USER 1000:1000
WORKDIR /home/node
EXPOSE 8082
ENTRYPOINT ["shepod-agent"]
