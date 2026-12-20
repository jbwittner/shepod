# syntax=docker/dockerfile:1
# The Shepod images, built from the same commit:
#   docker build --target core  -t shepod/core:dev .
#   docker build --target agent -t shepod/agent:dev .
ARG NODE_IMAGE=node:24-trixie-slim

# ---------- Build: the whole workspace, then one self-contained folder per image ----------
FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /src

# Dependencies first, so that a source change does not reinstall them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/agent-protocol/package.json packages/agent-protocol/
COPY packages/front-api/package.json packages/front-api/
COPY packages/core/package.json packages/core/
COPY packages/agent/package.json packages/agent/
COPY packages/front/package.json packages/front/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages ./packages
RUN pnpm build \
 && pnpm --filter @jbwittner/shepod-core deploy --prod /out/core \
 && pnpm --filter @jbwittner/shepod-agent deploy --prod /out/agent

# ---------- Core: API, agents' WebSocket, built front end. No SDK, no git. ----------
FROM ${NODE_IMAGE} AS core
ENV NODE_ENV=production \
    SHEPOD_STATIC_DIR=/app/front
WORKDIR /app
COPY --from=build /out/core ./
COPY --from=build /src/packages/front/build ./front
USER node
# 8080: front end and API. 8081: agents' WebSocket.
EXPOSE 8080 8081
CMD ["node", "dist/main.js"]

# ---------- Agent base image ----------
# Contract, stable across minor versions: user node (uid 1000), HOME=/home/node as the agent's disk,
# secrets in /run/secrets, port 8082, entry point shepod-agent, git and sudo installed.
# To extend it: FROM this image, USER root, install your tools, then USER node.
FROM ${NODE_IMAGE} AS agent
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git sudo \
 && rm -rf /var/lib/apt/lists/* \
 && echo "node ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/node \
 && chmod 0440 /etc/sudoers.d/node
COPY --from=build /out/agent /opt/shepod-agent
RUN chmod +x /opt/shepod-agent/dist/main.js \
 && ln -s /opt/shepod-agent/dist/main.js /usr/local/bin/shepod-agent
ENV NODE_ENV=production \
    HOME=/home/node
USER node
WORKDIR /home/node
EXPOSE 8082
ENTRYPOINT ["shepod-agent"]
