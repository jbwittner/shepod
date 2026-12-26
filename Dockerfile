# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The Shepod images, built from the same commit:
#   docker build --target core  -t ghcr.io/jbwittner/shepod-core:dev .
#   docker build --target agent -t ghcr.io/jbwittner/shepod-agent:dev .
# Pinned by digest, renewed by Renovate (renovate.json).
ARG NODE_IMAGE=node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6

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
# secrets in environment variables, port 8082, entry point shepod-agent, git, gh and sudo installed, and
# the codex command, only to log in: the Codex of the agent itself, so that both have one version.
# To extend it: FROM this image, USER root, install your tools, then USER 1000:1000 (numeric, so that
# Kubernetes' runAsNonRoot can check it).
FROM ${NODE_IMAGE} AS agent
# GitHub's own packages: Debian's gh is years behind. The checksum is the one its installation guide gives.
ADD --checksum=sha256:6084d5d7bd8e288441e0e94fc6275570895da18e6751f70f057485dc2d1a811b --chmod=644 \
  https://cli.github.com/packages/githubcli-archive-keyring.gpg /etc/apt/keyrings/githubcli.gpg
# The certificates first: this repository is read over HTTPS.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git sudo \
 && echo "deb [signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/githubcli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/* \
 && echo "node ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/node \
 && chmod 0440 /etc/sudoers.d/node
# git asks gh for the token of GH_TOKEN, for github.com only: nothing is written on the agent's disk.
RUN git config --system credential.https://github.com.helper '!/usr/bin/gh auth git-credential'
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
# The process answers: /readyz would call an agent without its credential unhealthy, and some hosts
# restart those. compose.yaml, which never does, checks /readyz instead.
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8082/livez').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["shepod-agent"]
