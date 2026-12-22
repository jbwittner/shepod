# Installation

Shepod runs as one **core** (the API, the front end and the agents' WebSocket), its **Postgres** database, and one container per **agent**. This guide installs it with Docker Compose; to run the core and an agent from sources with Node, see [Getting started to develop](development.md#3-run-shepod-from-sources). The [configuration guide](configuration.md) lists every variable and endpoint.

## Requirements

- Docker with the Compose plugin (`docker compose version`).
- `openssl`, used to generate the agents' tokens.
- To build the images from sources, a clone of this repository: the Compose files live in `deploy/compose/`. To run the published images, nothing else: see [Run the published images](#run-the-published-images).
- For the agent to answer: a Claude subscription, and Claude Code on a machine of yours, to run `claude setup-token` once.

## Start the core and a first agent

```bash
cd deploy/compose
./init-secrets.sh demo
docker compose up -d --build
```

1. `./init-secrets.sh demo` writes into `.env`, next to `compose.yaml`:
   - `POSTGRES_PASSWORD`, the database's password, from which `compose.yaml` builds the core's `SHEPOD_DATABASE_URL`;
   - `SHEPOD_FRONT_TOKEN`, the access token you paste on the sign-in page;
   - `SHEPOD_CORE_TOKEN_DEMO`, the token shared by the core (`SHEPOD_CORE_TOKENS`) and the agent named `demo` (`SHEPOD_CORE_TOKEN`).

   It cannot create the Claude token, and says so while `.env` does not hold it: see [Give the agent its Claude token](#give-the-agent-its-claude-token).

   Docker Compose reads `.env` and passes these values to the containers as environment variables. The file is ignored by git and readable by you only. Running the script again keeps the existing values and only adds the missing ones: rerun it after an update that adds a secret.

   **Upgrading from secret files:** an older version kept the secrets in `secrets/`. `./init-secrets.sh demo` takes their values from there, so that Postgres keeps the password its volume was created with. Check `.env`, then delete `secrets/`.

2. `docker compose up -d --build` builds the `core` and `agent` images from the repository's sources (`compose.override.yaml`, read automatically next to `compose.yaml`) and starts them.
3. The containers turn `healthy` once they are ready: `pg_isready` for Postgres, `/readyz` for the core and the agent. The core waits for Postgres to be healthy before it starts, and its `/readyz` answers 503 whenever Postgres does not answer:

   ```bash
   docker compose ps
   ```

   Until it has its Claude token, the agent stays `unhealthy`. It keeps running, and the core works without it.

The front end is on <http://127.0.0.1:8080>. Sign in with the value of `SHEPOD_FRONT_TOKEN` in `.env`; the session lasts 30 days. The session cookie is `Secure`: browsers keep it over HTTP only on `127.0.0.1` and `localhost`, so serve the front end over HTTPS (a reverse proxy, or a VPN such as Tailscale) to open it from another machine. The core is published on `127.0.0.1` only, never on all interfaces; change the host port with `SHEPOD_HTTP_PORT`. Postgres is not published at all: only the core reaches it, on the internal `db` network.

## Give the agent its Claude token

An agent calls Claude with your own subscription. Without a token, the front end shows it as "not ready", names the missing variable, and the core refuses its messages.

The commands below run in the folder of your `compose.yaml` and `.env`: `deploy/compose/` in a clone, or the folder you created for the [published images](#run-the-published-images).

1. On your machine, with Claude Code installed, run `claude setup-token` and follow its steps. It prints a token.
2. Add the token to `.env`, on its own line:

   ```bash
   SHEPOD_CLAUDE_OAUTH_TOKEN=<the token>
   ```

3. Run `docker compose up -d`. It recreates the agent with its token; `docker compose restart` would keep the old value.
4. When the agent is no longer "not ready", choose it on <http://127.0.0.1:8080>, write a message and press "Start".

The token gives access to your Claude account: keep `.env` to yourself, and never commit it. One agent uses one account. Anthropic reserves these tokens for a person's own use, and Shepod does not support API keys.

### What Claude may do without asking

Claude runs **every command it wants in the agent's container, without asking you**: it reads and changes files, reaches the Internet, and becomes `root` with `sudo`. The container is the only boundary. So do not give the agent anything you would not give Claude:

- no folder of your machine that matters, and never the Docker socket;
- no password, key or token in its environment or its files, beyond the ones it needs. Claude can read them all, its own token and the agent's core token included;
- no network where it could reach something private. With the `compose.yaml` of this repository, the agent can reach your local network. Compose alone does not prevent it: the `egress` network is the agent's only way out, so an agent without it cannot call Claude either. Blocking the local network takes firewall rules on the machine.

### Known limits

- Claude can write its own settings files: the `.claude/settings.json` of any conversation's folder, since all are on the same disk, and those of the whole container, with `sudo`. They can affect **every conversation of that agent**: change the account or the settings of later turns, or send the token and the requests to another address, despite the variables Shepod removes. Treat the agent's container and its token as one trust zone: when in doubt, remove the container, delete its volume, revoke the Claude token, and replace the agent's core token, which Claude can read too: delete the `SHEPOD_CORE_TOKEN_<NAME>` line from `.env` (`SHEPOD_CORE_TOKEN_DEMO` for `demo`) and `secrets/core_token_<name>` if an older version left it, run `./init-secrets.sh <name>`, which creates a new one, then `docker compose up -d`, which recreates the core and the agent with it.
- A `CLAUDE.md` file in `/home/node` or `/home/node/sessions` gives its instructions to every conversation of that agent, whoever wrote it, Claude included.
- Do not count on `/clear` to make Claude forget: each message resumes the conversation's session. Start a new conversation instead.
- Over HTTP/1.1, keep at most five conversations open at once in a browser, one per tab. It allows six connections to the core, and each open conversation holds one: with six, everything else waits, so the lists do not load, and sending or stopping seems to hang. A reverse proxy that serves HTTP/2 removes this limit.
- Claude cannot leave work running and come back to it after its answer; a command that exceeds its time limit (2 minutes by default, 10 at most) is stopped.
- A turn does not survive a restart of the agent or of the core: it ends as failed, and you send the message again.
- When the agent's disk is deleted, Claude forgets its conversations; the front end still shows them.

Proxies, certificates and request sizes are in the [configuration guide](configuration.md).

## Run the published images

Without a clone, Docker Compose pulls the images that the CI publishes on ghcr.io, and two files are downloaded from GitHub: the example `compose.yaml` (Postgres, the core and an agent named `demo`) and `init-secrets.sh`. Both are taken from the commit of the images, so that they match them.

1. Choose a tag on the [core's package page](https://github.com/jbwittner/shepod/pkgs/container/shepod-core): every commit on `main` publishes `main-<UTC commit date>-<sha>`. The agent's image has the same tag.
2. Download the files of that commit, write the secrets and the tag into `.env`, and start:

   ```bash
   mkdir shepod && cd shepod
   tag=main-<UTC commit date>-<sha>     # the tag chosen at step 1
   base="https://raw.githubusercontent.com/jbwittner/shepod/${tag##*-}/deploy/compose"
   curl -fsSLO "$base/compose.yaml"
   curl -fsSLO "$base/init-secrets.sh"
   chmod +x init-secrets.sh
   ./init-secrets.sh demo
   echo "SHEPOD_VERSION=$tag" >> .env
   docker compose up -d
   ```

   `${tag##*-}` is the commit of the tag, its last part. Without `compose.override.yaml`, which only the repository holds, `docker compose up` pulls the images instead of building them.

3. Check that Postgres and the core turn `healthy` (`docker compose ps`), then open <http://127.0.0.1:8080>.
4. [Give the agent its Claude token](#give-the-agent-its-claude-token), in this same folder.

To update, choose a newer tag, download both files again from its commit, replace `SHEPOD_VERSION` in `.env`, then run `./init-secrets.sh demo` (it keeps the existing secrets and adds the missing ones), `docker compose up -d core`, and `docker compose up -d` once the core is `healthy`. [The core goes first](#stop-update-remove). To add an agent, follow the next section without `--build`.

Only the tags published since this guide reached `main` work this way: the `compose.yaml` of an older commit names other images, and its images read the secrets from files.

## Add an agent

1. Create its token: `./init-secrets.sh <name>`.
2. In `compose.yaml`, copy the `agent-demo` service and its `agent-demo-home` volume, and rename them after the new agent. Set `SHEPOD_AGENT_NAME` to the new name, and its `SHEPOD_CORE_TOKEN` to `${SHEPOD_CORE_TOKEN_<NAME>}` (upper case, dashes as underscores). The copy uses the same Claude token as `demo`; for another account, read another variable of `.env`, such as `SHEPOD_CLAUDE_OAUTH_TOKEN: ${SHEPOD_CLAUDE_OAUTH_TOKEN_<NAME>:-}`. `init-secrets.sh` only looks for `SHEPOD_CLAUDE_OAUTH_TOKEN`: ignore its message if every agent reads a variable of its own.
3. In the `core` service, add `,<name>=${SHEPOD_CORE_TOKEN_<NAME>}` to `SHEPOD_CORE_TOKENS`.
4. Apply: `docker compose up -d --build`.

The core knows its agents from `SHEPOD_CORE_TOKENS`, read at startup: an agent missing from it is refused, and the core restarts when step 4 changes it.

## Give the agents a role

By default, every agent is the same. A Git repository can give each one its identity, its model, its limits and its skills: see [Profiles and skills](profiles.md).

## Stop, update, remove

```bash
docker compose down              # stop; the agents' disks are kept
docker compose down -v           # stop and delete the database and the agents' disks: everything is lost
```

To update from the latest sources, rebuild the core, then the agents once it is `healthy` (`docker compose ps`):

```bash
git pull
docker compose up -d --build core
docker compose up -d --build
```

Update the core before the agents: it accepts agents of its own contract version and of the previous one, but refuses a newer agent.

The database lives in the `postgres-data` volume. Its backups are your responsibility, for example with `docker compose exec postgres pg_dump --username=shepod shepod > shepod.sql`.

## Extend the agent image

The agent image is a contract, stable across minor versions: user `node` (uid 1000), `HOME=/home/node` as the agent's disk, secrets in environment variables (`SHEPOD_CORE_TOKEN`, `SHEPOD_CLAUDE_OAUTH_TOKEN`), port 8082, entry point `shepod-agent`, with `git` and `sudo` installed. To add your own tools:

```dockerfile
FROM ghcr.io/jbwittner/shepod-agent:<tag>
USER root
RUN apt-get update && apt-get install -y --no-install-recommends <your tools> && rm -rf /var/lib/apt/lists/*
USER 1000:1000
```

Switch back with the numeric `USER 1000:1000`, not `USER node`: Kubernetes' `runAsNonRoot` can only check a numeric user, and refuses to start a container whose user is a name.

`<tag>` is a published tag, or `dev` for the image built from sources. Then point the agent's service in `compose.yaml` to your image.

## Published images and packages

Every commit on `main` publishes:

- the images `ghcr.io/jbwittner/shepod-core` and `ghcr.io/jbwittner/shepod-agent`, tagged `main-<UTC commit date>-<sha>`;
- the npm packages `@jbwittner/shepod-common` and `@jbwittner/shepod-agent` on the GitHub npm registry, as `<version>-main-<sha>` under the dist-tag `main`. The `shepod-agent` package lets you run an agent in another image or on a VM.

There is no released version yet: the [release workflow](specs/2026-12-20-release-workflow-design.md) is designed but deferred.
