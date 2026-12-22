# Installation

With Docker Compose, in about five minutes. To run from sources with Node, see [Development](development.md).

```mermaid
flowchart LR
    browser["Browser"] -->|"127.0.0.1:8080"| core
    subgraph compose["Docker Compose"]
        core["core"] -->|"network db"| postgres[("postgres")]
        demo["agent-demo"] -->|"network agents"| core
    end
    demo -->|"network egress"| internet["Internet, Claude"]
```

**You need:** Docker with the Compose plugin, `openssl`, a Claude subscription, and Claude Code on any machine of yours.

## Start

1. **Create the secrets.** They go into `.env`, which git ignores.

   ```bash
   cd deploy/compose
   ./init-secrets.sh demo
   ```

2. **[Give the agent its Claude token](#give-the-agent-its-claude-token).**

3. **Start everything.**

   ```bash
   docker compose up -d --build
   ```

4. **Check** that the three containers are `healthy`.

   ```bash
   docker compose ps
   ```

5. **Sign in** on <http://127.0.0.1:8080> with the `SHEPOD_FRONT_TOKEN` of `.env`.

> **From another machine,** serve it over HTTPS: a reverse proxy, or a VPN such as Tailscale. Over plain HTTP, browsers keep the session cookie only on `localhost` and `127.0.0.1`.

### Give the agent its Claude token

1. Run `claude setup-token` on your machine, and follow its steps.
2. Add the token it prints to `.env`:

   ```bash
   SHEPOD_CLAUDE_OAUTH_TOKEN=<the token>
   ```

3. Run `docker compose up -d`. A `restart` would keep the old value.

Without it, the agent shows "not ready" and takes no message. API keys are not supported.

> This token opens your Claude account, and Anthropic reserves it for your own use. Never share or commit it.

## What an agent can do

**Claude runs any command in its container without asking you**, `sudo` included. The container is the only boundary.

| Do not give it…                             | Because                                                   |
| ------------------------------------------- | --------------------------------------------------------- |
| a folder that matters, or the Docker socket | it can change or delete everything it reaches             |
| a secret it does not need                   | it can read them all, its own two tokens included         |
| a sensitive local network                   | this `compose.yaml` does not block it: use firewall rules |

One agent is one trust zone: a conversation can leave files, such as a `CLAUDE.md` or settings, that change the next ones.

**If you doubt an agent:**

1. Remove its container and its volume.
2. Revoke its Claude token, and create another one.
3. Delete its `SHEPOD_CORE_TOKEN_<NAME>` line from `.env`, and `secrets/core_token_<name>` if an old version left it.
4. Run `./init-secrets.sh <name>`, then `docker compose up -d`.

To limit an agent to reading, give it a [`read-only` profile](profiles.md#the-profile).

## Add an agent

Here, an agent named `researcher`.

1. Create its token:

   ```bash
   ./init-secrets.sh researcher
   ```

2. In `compose.yaml`, declare it to the core:

   ```yaml
   SHEPOD_CORE_TOKENS: demo=${SHEPOD_CORE_TOKEN_DEMO},researcher=${SHEPOD_CORE_TOKEN_RESEARCHER}
   ```

3. Add its service, and its volume:

   ```yaml
   services:
     agent-researcher:
       <<: *agent
       environment:
         SHEPOD_AGENT_NAME: researcher
         SHEPOD_CORE_URL: ws://core:8081
         SHEPOD_CORE_TOKEN: ${SHEPOD_CORE_TOKEN_RESEARCHER}
         SHEPOD_CLAUDE_OAUTH_TOKEN: ${SHEPOD_CLAUDE_OAUTH_TOKEN:-}
       volumes:
         - agent-researcher-home:/home/node

   volumes:
     agent-researcher-home: {}
   ```

4. Apply:

   ```bash
   docker compose up -d
   ```

- In variable names, dashes become underscores: `dev-java` → `SHEPOD_CORE_TOKEN_DEV_JAVA`.
- For another Claude account, read another variable, such as `${SHEPOD_CLAUDE_OAUTH_TOKEN_RESEARCHER:-}`.
- If you use a [configuration repository](profiles.md), list the agent there too.

## Extend the agent image

Add your tools with a `Dockerfile`:

```dockerfile
FROM ghcr.io/jbwittner/shepod-agent:<tag>
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-21-jdk-headless maven \
 && rm -rf /var/lib/apt/lists/*
# Numeric: Kubernetes' runAsNonRoot refuses a name.
USER 1000:1000
```

`<tag>` is a [published tag](#published-images-and-packages), or `dev` for the image built from sources. Then set `image:` in the agent's service.

**What the image guarantees:** user `node` (1000), its disk in `/home/node`, port 8082, entry point `shepod-agent`, `git` and `sudo` installed, secrets in environment variables.

## Run the published images

No clone needed: two files and a tag.

1. Choose a tag on the [core's package page](https://github.com/jbwittner/shepod/pkgs/container/shepod-core), such as `main-20261220170326-6eb3feb`. The agent has the same.
2. Download the files of that commit, and start:

   ```bash
   mkdir shepod && cd shepod
   tag=main-<date>-<sha>     # the tag of step 1
   base="https://raw.githubusercontent.com/jbwittner/shepod/${tag##*-}/deploy/compose"
   curl -fsSLO "$base/compose.yaml"
   curl -fsSLO "$base/init-secrets.sh"
   chmod +x init-secrets.sh
   ./init-secrets.sh demo
   echo "SHEPOD_VERSION=$tag" >> .env
   docker compose up -d
   ```

3. [Give the agent its Claude token](#give-the-agent-its-claude-token), in this folder.

## Stop, update, remove

| I want to…                           | Command                  |
| ------------------------------------ | ------------------------ |
| stop, and keep everything            | `docker compose down`    |
| delete everything, database included | `docker compose down -v` |

**Update the core first:** it accepts agents of the previous version, but refuses newer ones.

From a clone:

```bash
git pull
./init-secrets.sh demo                  # adds the new secrets, keeps the others
docker compose up -d --build --wait core
docker compose up -d --build
```

With the published images: download both files again from the new tag, replace `SHEPOD_VERSION` in `.env`, then run the same commands without `git pull` and `--build`.

**Back up the database:** it holds your conversations.

```bash
docker compose exec postgres pg_dump --username=shepod shepod > shepod.sql
```

## Known limits

- **After a restart** of the core or of an agent, the message in progress fails: send it again.
- **`/clear` does not make Claude forget.** Start a new conversation.
- **Nothing runs after the answer.** A command is stopped after 2 minutes by default, 10 at most.
- **Five open conversations per browser,** one per tab, over HTTP/1.1. A reverse proxy with HTTP/2 removes this limit.
- **An agent's disk is its memory.** Without it, Claude forgets its conversations; the web screen still shows them.

## Published images and packages

Every commit on `main` publishes:

| What                                                              | Version                 |
| ----------------------------------------------------------------- | ----------------------- |
| `ghcr.io/jbwittner/shepod-core`, `ghcr.io/jbwittner/shepod-agent` | `main-<UTC date>-<sha>` |
| npm: `@jbwittner/shepod-agent`, `@jbwittner/shepod-common`        | `<version>-main-<sha>`  |

The npm packages are on the GitHub registry: `shepod-agent` runs an agent in another image or on a VM.
