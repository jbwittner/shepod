# Installation

Shepod runs as one **core** (the API, the front end and the agents' WebSocket), its **Postgres** database, and one container per **agent**. This guide installs it with Docker Compose; to run the core and an agent from sources with Node, without Docker, see [Getting started to develop](development.md#3-run-shepod-from-sources-without-docker). The [configuration guide](configuration.md) lists every variable and endpoint.

## Requirements

- Docker with the Compose plugin (`docker compose version`).
- `openssl`, used to generate the agents' tokens.
- A clone of this repository: the Compose files live in `deploy/compose/`.

## Start the core and a first agent

```bash
cd deploy/compose
./init-secrets.sh demo
docker compose up -d --build
```

1. `./init-secrets.sh demo` creates, in `secrets/`:
   - `postgres_password` and `database_url`, the database's password and the core's connection URL;
   - `core_token_demo`, the token shared by the core and the agent named `demo`.

   The `secrets/` folder is ignored by git. Running the script again keeps the existing files and only creates the missing ones: rerun it after an update that adds a secret.
2. `docker compose up -d --build` builds the `core` and `agent` images from the repository's sources (`compose.override.yaml`, read automatically next to `compose.yaml`) and starts them.
3. The containers turn `healthy` once they answer: `pg_isready` for Postgres, `/readyz` for the core and the agent. The core waits for Postgres to be healthy before it starts, and its `/readyz` answers 503 whenever Postgres does not answer:

   ```bash
   docker compose ps
   ```

The front end is on <http://127.0.0.1:8080>. The core is published on `127.0.0.1` only, never on all interfaces; change the host port with `SHEPOD_HTTP_PORT`. Postgres is not published at all: only the core reaches it, on the internal `db` network.

## Add an agent

1. Create its token: `./init-secrets.sh <name>`.
2. In `compose.yaml`, copy the `agent-demo` service, its `agent-demo-home` volume and its `core_token_demo` secret, and rename them after the new agent. Set `SHEPOD_AGENT_NAME` to the new name.
3. In the `core` service, mount the new token under `/run/secrets/core_tokens/<name>`.
4. Apply: `docker compose up -d --build`.

The core knows its agents from the files in `core_tokens/`: an agent whose token is not mounted in the core is refused.

## Stop, update, remove

```bash
docker compose down              # stop; the agents' disks are kept
git pull && docker compose up -d --build   # rebuild from the latest sources
docker compose down -v           # stop and delete the database and the agents' disks: everything is lost
```

The database lives in the `postgres-data` volume. Its backups are your responsibility, for example with `docker compose exec postgres pg_dump --username=shepod shepod > shepod.sql`.

## Extend the agent image

The agent image is a contract, stable across minor versions: user `node` (uid 1000), `HOME=/home/node` as the agent's disk, secrets in `/run/secrets`, port 8082, entry point `shepod-agent`, with `git` and `sudo` installed. To add your own tools:

```dockerfile
FROM shepod/agent:dev
USER root
RUN apt-get update && apt-get install -y --no-install-recommends <your tools> && rm -rf /var/lib/apt/lists/*
USER node
```

Then point the agent's service in `compose.yaml` to your image.

## Published images and packages

Every commit on `main` publishes:

- the images `ghcr.io/jbwittner/shepod-core` and `ghcr.io/jbwittner/shepod-agent`, tagged `main-<UTC commit date>-<sha>`;
- the npm packages `@jbwittner/shepod-common` and `@jbwittner/shepod-agent` on the GitHub npm registry, as `<version>-main-<sha>` under the dist-tag `main`. The `shepod-agent` package lets you run an agent in another image or on a VM.

There is no released version yet: the [release workflow](specs/2026-12-20-release-workflow-design.md) is designed but deferred.
