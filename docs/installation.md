# Installation

Shepod runs as one **core** (the API, the front end and the agents' WebSocket), its **Postgres** database, and one container per **agent**. This guide installs it with Docker Compose; to run the core and an agent from sources with Node, see [Getting started to develop](development.md#3-run-shepod-from-sources). The [configuration guide](configuration.md) lists every variable and endpoint.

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

1. `./init-secrets.sh demo` writes into `.env`, next to `compose.yaml`:
   - `POSTGRES_PASSWORD`, the database's password, from which `compose.yaml` builds the core's `SHEPOD_DATABASE_URL`;
   - `SHEPOD_CORE_TOKEN_DEMO`, the token shared by the core (`SHEPOD_CORE_TOKENS`) and the agent named `demo` (`SHEPOD_CORE_TOKEN`).

   Docker Compose reads `.env` and passes these values to the containers as environment variables. The file is ignored by git and readable by you only. Running the script again keeps the existing values and only adds the missing ones: rerun it after an update that adds a secret.

   **Upgrading from secret files:** an older version kept the secrets in `secrets/`. `./init-secrets.sh demo` takes their values from there, so that Postgres keeps the password its volume was created with. Check `.env`, then delete `secrets/`.

2. `docker compose up -d --build` builds the `core` and `agent` images from the repository's sources (`compose.override.yaml`, read automatically next to `compose.yaml`) and starts them.
3. The containers turn `healthy` once they answer: `pg_isready` for Postgres, `/readyz` for the core and the agent. The core waits for Postgres to be healthy before it starts, and its `/readyz` answers 503 whenever Postgres does not answer:

   ```bash
   docker compose ps
   ```

The front end is on <http://127.0.0.1:8080>. The core is published on `127.0.0.1` only, never on all interfaces; change the host port with `SHEPOD_HTTP_PORT`. Postgres is not published at all: only the core reaches it, on the internal `db` network.

## Add an agent

1. Create its token: `./init-secrets.sh <name>`.
2. In `compose.yaml`, copy the `agent-demo` service and its `agent-demo-home` volume, and rename them after the new agent. Set `SHEPOD_AGENT_NAME` to the new name, and its `SHEPOD_CORE_TOKEN` to `${SHEPOD_CORE_TOKEN_<NAME>}` (upper case, dashes as underscores).
3. In the `core` service, add `,<name>=${SHEPOD_CORE_TOKEN_<NAME>}` to `SHEPOD_CORE_TOKENS`.
4. Apply: `docker compose up -d --build`.

The core knows its agents from `SHEPOD_CORE_TOKENS`, read at startup: an agent missing from it is refused, and the core restarts when step 4 changes it.

## Stop, update, remove

```bash
docker compose down              # stop; the agents' disks are kept
git pull && docker compose up -d --build   # rebuild from the latest sources
docker compose down -v           # stop and delete the database and the agents' disks: everything is lost
```

The database lives in the `postgres-data` volume. Its backups are your responsibility, for example with `docker compose exec postgres pg_dump --username=shepod shepod > shepod.sql`.

## Extend the agent image

The agent image is a contract, stable across minor versions: user `node` (uid 1000), `HOME=/home/node` as the agent's disk, secrets in environment variables (`SHEPOD_CORE_TOKEN`), port 8082, entry point `shepod-agent`, with `git` and `sudo` installed. To add your own tools:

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
