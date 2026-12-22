# syntax=docker/dockerfile:1
# The recorder's container, built from the repository's root with the lockfile's versions (see README.md).
FROM node:24-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY spikes/claude-sdk/package.json spikes/claude-sdk/
RUN pnpm install --frozen-lockfile --filter @jbwittner/shepod-spike-claude-sdk
COPY spikes/claude-sdk/record.ts spikes/claude-sdk/redact.ts spikes/claude-sdk/secrets.ts spikes/claude-sdk/rules.ts spikes/claude-sdk/
RUN mkdir /recordings && chown node:node /recordings
USER node
ENTRYPOINT ["node", "/src/spikes/claude-sdk/record.ts"]
