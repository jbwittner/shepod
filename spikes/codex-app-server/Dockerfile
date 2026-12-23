# syntax=docker/dockerfile:1
# The prototype's container, built from the repository's root with the lockfile's versions (see README.md).
FROM node:24-trixie-slim
# bubblewrap is what Codex's sandbox uses on Linux.
RUN apt-get update \
 && apt-get install -y --no-install-recommends bubblewrap ca-certificates git \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY spikes/codex-app-server/package.json spikes/codex-app-server/
RUN pnpm install --frozen-lockfile --filter @jbwittner/shepod-spike-codex-app-server
# Dockerfile.dockerignore chooses the files: the *.ts and, when it exists, scenarios/.
COPY spikes/codex-app-server/ spikes/codex-app-server/
ENV PATH="/src/spikes/codex-app-server/node_modules/.bin:$PATH"
RUN mkdir /out && chown node:node /out
USER node
ENTRYPOINT ["node", "/src/spikes/codex-app-server/run.ts"]
