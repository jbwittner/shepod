# Installation

With Docker Compose and the published images: no clone, nothing to build.

To use your own build, see [Build the images locally](#build-the-images-locally). To work on the code, see [Development](development.md).

```mermaid
flowchart LR
    browser["Browser"] -->|"127.0.0.1:8080"| core
    subgraph compose["Docker Compose"]
        core["core"] -->|"network db"| postgres[("postgres")]
        demo["agent-demo"] -->|"network agents"| core
    end
    demo -->|"network egress"| internet["Internet, Claude or ChatGPT"]
```

**You need:** Docker with the Compose plugin, `openssl`, a Claude subscription, and Claude Code on any machine of yours. For [Codex](#a-codex-agent), a ChatGPT subscription instead.

## Start

1. **Choose a version** on the [core's package page](https://github.com/jbwittner/shepod/pkgs/container/shepod-core): the latest `main-<date>-<sha>` tag. The agent's image has the same.

2. **Download** the two files of that version:

   ```bash
   mkdir shepod && cd shepod
   tag=main-20261222135843-2497ba3     # replace with your tag
   base="https://raw.githubusercontent.com/jbwittner/shepod/${tag##*-}/deploy/compose"
   curl -fsSLO "$base/compose.yaml"
   curl -fsSLO "$base/init-secrets.sh"
   chmod +x init-secrets.sh
   ```

3. **Write the version and the secrets** into `.env`:

   ```bash
   echo "SHEPOD_VERSION=$tag" >> .env
   ./init-secrets.sh demo
   ```

4. **[Give the agent its Claude token](#give-the-agent-its-claude-token).**

5. **Start.** Docker pulls the images from ghcr.io:

   ```bash
   docker compose up -d
   ```

6. **Check** that the three containers are `healthy`:

   ```bash
   docker compose ps
   ```

7. **Sign in** on <http://127.0.0.1:8080> with the `SHEPOD_FRONT_TOKEN` of `.env`.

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

**Claude, or Codex, runs any command in its container without asking you**, `sudo` included. The container is the only boundary.

> [!CAUTION]
> **Shepod limits a leak, it does not prevent one.** Consider that whoever compromises an agent gets everything in its container: its Claude token or ChatGPT login, its other secrets, its files and its conversations. The container is there to keep the damage to that one agent.
>
> **With Claude, one file can be enough.** A Claude agent loads the `.claude/` folder at the root of the conversation's folder, `~/sessions/<conversation>/`. A `settings.json` there can send the Claude token and your messages to someone else, or run a command, from the next message, without the model doing anything wrong.

**What the commands print leaves the container:** the core stores it in its database and shows it in the conversation. Shepod masks only [the tokens it knows](interface.md#follow-the-work), not your other secrets.

The risk of the `.claude/` folder was tried with the real Claude Code. The file gets there when a repository is cloned directly into the conversation's folder, or when a command writes it. In a repository cloned into a subfolder, as `git clone` does by default, the same file had no effect, but the code that the agent runs there can still steal its secrets.

Shepod keeps loading this folder on purpose: it also brings the skills, sub-agents, commands and hooks found there. So:

- **For a repository that you do not trust,** use an agent of its own, with no other secret, and read its `.claude/` first.
- **A Codex agent** does not trust the settings of the repository, but its commands can still read its login.

| Do not give it…                             | Because                                                   |
| ------------------------------------------- | --------------------------------------------------------- |
| a folder that matters, or the Docker socket | it can change or delete everything it reaches             |
| a secret it does not need                   | it can read them all, its own credentials included        |
| a sensitive local network                   | this `compose.yaml` does not block it: use firewall rules |

**The web screen's API** is not on the agents' network: `core:8080` refuses the connection. Two ways may remain, since agents reach the Internet through your machine:

- **With Docker Desktop,** an agent reaches the port published on your machine, through `host.docker.internal`, and the core's address on its other network.
- **With Docker on Linux,** this was not tried.

There, only `SHEPOD_FRONT_TOKEN` stops it: keep the long one that `init-secrets.sh` creates, and never give it to an agent.

One agent is one trust zone: a conversation can leave files, such as a `CLAUDE.md` or settings, that change the next ones.

**If you doubt an agent:**

1. Remove its container and its volume.
2. Revoke its Claude token, and create another one. For a Codex agent, look in the security settings of your ChatGPT account for how to end its session: Shepod cannot do it.
3. Delete its `SHEPOD_CORE_TOKEN_<NAME>` line from `.env`, and `secrets/core_token_<name>` if an old version left it.
4. Run `./init-secrets.sh <name>`, then `docker compose up -d`.

**To limit an agent,** act on what surrounds it, since no setting of its profile does:

- **its secrets:** the smallest rights for each one, such as a GitHub token that only reads;
- **its network:** firewall rules, or a network policy on Kubernetes;
- **its work:** an agent of its own, without another secret, for what you do not trust.

## Give it GitHub

With a token, an agent clones your private repositories, pushes branches and opens pull requests with `git` and `gh`, as you do.

1. On GitHub, create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for this agent:
   - **Repository access:** only the repositories it works on;
   - **Permissions:** "Contents" and "Pull requests", both in read and write. Add "Workflows" only if it must change `.github/workflows/`;
   - **Expiration:** as short as suits you.
2. Add it to `.env`, under the name that `compose.yaml` reads for this agent:

   ```bash
   GITHUB_TOKEN_DEMO=<the token>
   ```

   For another agent, add the line `GH_TOKEN: ${GITHUB_TOKEN_RESEARCHER:-}` to its service.

3. Apply, then say who signs its commits. This is kept on the agent's disk:

   ```bash
   docker compose up -d
   docker compose exec agent-demo git config --global user.name "demo (agent)"
   docker compose exec agent-demo git config --global user.email "<your address>"
   ```

   GitHub gives you a [`noreply` address](https://github.com/settings/emails), which keeps yours private.

4. Check it, with one of your private repositories:

   ```bash
   docker compose exec agent-demo gh repo view <owner>/<repository>
   docker compose exec agent-demo git ls-remote https://github.com/<owner>/<repository>
   ```

Then ask for the work in a conversation: "Clone `https://github.com/<owner>/<repository>`, fix …, push a branch and open a pull request." You read the changes on GitHub, or in the ["Changes" tab](interface.md#the-changes-of-an-agent) of the conversation, even before a commit.

> [!CAUTION]
> **Every command of the agent can read this token**, and so can the code of a repository it runs. Shepod does not hide it if the agent writes it in an answer. Protect your main branch on GitHub, so that nothing reaches it without a pull request that you approve.

- **Addresses in `https://` only:** the image has no SSH client.
- **Do not run `gh auth login`,** nor put the token in the address of a repository: it would be written on the agent's disk.
- **Each conversation has its own folder,** so it clones the repository again. To go on with a pull request, go on with its conversation.
- **Clone into a subfolder,** as `git clone` does by default, for the reason given in [What an agent can do](#what-an-agent-can-do).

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
         SHEPOD_PROVIDER: claude-code
         SHEPOD_MODEL: claude-sonnet-5-6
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
- `SHEPOD_PROVIDER` and `SHEPOD_MODEL` are [required](configuration.md#provider-and-model): each agent has its own default model.
- For another Claude account, read another variable, such as `${SHEPOD_CLAUDE_OAUTH_TOKEN_RESEARCHER:-}`.
- If you use a [configuration repository](profiles.md), list the agent there too.

## A Codex agent

It runs Codex with your ChatGPT account. For now, it [refuses a profile](profiles.md#what-each-provider-applies) that holds some settings of a sub-agent.

1. **Allow the login by code** in the security settings of ChatGPT. It is a beta, off by default.
2. **[Add an agent](#add-an-agent)** named `codex`, with these variables, and no Claude token. `compose.yaml` holds the whole service, commented, just after `agent-demo`, and its volume at the end of the file:

   ```yaml
   SHEPOD_PROVIDER: codex
   SHEPOD_MODEL: gpt-6.3-astra
   ```

3. **Start it:** `docker compose up -d`. It is "not ready", and says that the login is to make.
4. **Log in,** from the agent itself, and follow the steps it prints:

   ```bash
   docker compose exec agent-codex codex login --device-auth
   ```

   The agent is ready within a minute, without a restart.

**To make `demo` this agent instead:**

1. Set `SHEPOD_PROVIDER=codex` and `SHEPOD_MODEL=gpt-6.3-astra` in `.env`.
2. Remove the line `SHEPOD_CLAUDE_OAUTH_TOKEN` of the service `agent-demo` in `compose.yaml`. The one of `.env` may stay: your other agents may read it.
3. Run `docker compose up -d`, then log in with `docker compose exec agent-demo codex login --device-auth`.

### Change its account

Stop the agent first, log in with a temporary container on the same disk, then start it again:

```bash
docker compose stop agent-codex
docker compose run --rm --entrypoint codex agent-codex login --device-auth
docker compose up -d agent-codex
```

Replace `agent-codex` with the service of your agent, such as `agent-demo`.

- **Why stop it:** while the agent runs, Codex may be renewing the former login, and could write it over the new one.
- **Not needed** for the first login, nor for a new one after an expired session: there is nothing left to renew.
- **Finish what you start:** Codex deletes the former login as soon as a new one begins. Cancelled, it leaves the agent without any.

Elsewhere, in the same order. These three were not tried:

- **Kubernetes:** scale the agent to 0, run `codex login --device-auth` in a temporary pod with the same image, user and volume, delete this pod, then scale back to 1.
- **npm:** stop the service, run `codex login --device-auth` as its user, then start it.
- **From sources:** stop `pnpm dev`, run the login command [below](#run-from-sources), then start it again.

### Its login lives on its disk

Codex renews its login by itself, and each renewal cancels the former tokens. So:

- **One login per agent, never a copy.** Do not copy `auth.json` from your machine nor from another agent.
- **Never restore `.codex` from a backup,** nor clone its volume: its tokens are already used. Log in again.
- **One agent per disk.** A second one on the same volume is not ready, `disk already in use by another instance of this agent`, and takes over within 10 seconds once the first is gone. This lock was tried on a Docker volume, **not on a network volume** such as NFS.
- **Let it stop.** An agent usually stops within seconds, but may need up to 94 during a renewal: killed then, it may lose its login. Keep `stop_grace_period: 110s`.

### The settings of Codex

The agent imposes its own, so that an old file or a cloned repository does not send your login elsewhere:

- **`~/.codex/config.toml` belongs to Shepod,** which writes it again at each start, and before each message if it changed. One that it did not write is renamed `config.toml.before-shepod`.
- **A command of the agent can still change it in between,** and Codex may then read it. A line added to this file can start an MCP server until Shepod writes it again. The address settings that we tried there do not redirect the requests, since Shepod forces them. The same command could still read the login itself: give this agent only work that you trust it with.
- **`~/.codex/.env` is renamed** `.env.before-shepod`. Set a proxy on the agent itself, in its [variables](configuration.md#variables-passed-on-to-codex).
- **Settings of the whole machine are refused.** While `/etc/codex` holds `config.toml`, `managed_config.toml` or `requirements.toml`, the agent is not ready. So a machine whose Codex is managed cannot run a Codex agent outside a container.

### On Kubernetes

There is no manifest yet. In yours:

- `strategy: { type: Recreate }`, one replica, and one volume per pod, mounted on `/home/node`: two pods never share it.
- `terminationGracePeriodSeconds: 110`: the default, 30, may cut a renewal of the login.
- Log in with `kubectl exec -it <pod> -- codex login --device-auth`: the pod runs, even while it is not ready.

### Installed with npm

`shepod-agent` brings its own Codex, but not the `codex` command. Install it for the login, in the same version. Once the agent has started, run it as the same user, with the same `HOME`:

```bash
npm install --global @openai/codex@0.179.0
codex login --device-auth
```

This user must not use Codex for anything else: the agent takes `~/.codex` for itself.

With systemd, start `shepod-agent` directly in `ExecStart`, not through a shell or `npm`, and set both:

```ini
[Service]
KillMode=mixed
TimeoutStopSec=110
```

By default, systemd also sends the stop signal to Codex, which then leaves at once, even during a renewal, and may lose its login. With `mixed`, only the agent receives it, and it closes Codex at the right time.

**After a crash or a `SIGKILL`** outside a container, wait about 40 seconds before you start the agent again: its Codex may live up to 30 seconds more during a renewal, and two of them on one disk may lose the login. If your unit restarts by itself (`Restart=`), add `RestartSec=40`.

### Run from sources

1. On a fresh clone, create the `dev.env` files: `pnpm dev:env`.
2. In `packages/agent/dev.env`, set `SHEPOD_PROVIDER=codex` and `SHEPOD_MODEL=gpt-6.3-astra`, and remove `SHEPOD_CLAUDE_OAUTH_TOKEN`.
3. Start the agent: `pnpm dev`. It keeps this terminal.
4. In a second terminal, log in from the root of the repository, with the Codex of the agent and in [the agent's home](development.md#the-agents-home), so that your own login stays apart:

   ```bash
   CODEX_HOME= HOME="$HOME/.shepod-dev/<agent>" packages/agent/node_modules/.bin/codex login --device-auth
   ```

`<agent>` is `demo`, unless your shell sets `SHEPOD_AGENT_NAME`. The empty `CODEX_HOME` matters if your shell sets one: the login would go there.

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

`<tag>` is a [published tag](#published-images-and-packages), or `dev` for a [local build](#build-the-images-locally). Then set `image:` in the agent's service.

**What the image guarantees:** user `node` (1000), its disk in `/home/node`, port 8082, entry point `shepod-agent`, `git`, `gh`, `sudo` and the `codex` command installed, secrets in environment variables. Codex takes about 430 MB of it, on arm64.

## Install an agent with npm

For an agent in an image of your own, or on a VM. It needs Node 24 or later, and `git` 2.32 or later.

> [!NOTE]
> The core of this `compose.yaml` only takes agents of its own Docker networks: it does not publish their port, 8081. An agent on another machine cannot reach it yet.

The package is on the GitHub registry, which asks for a token even for a public package:

1. On GitHub, create a [personal access token (classic)](https://github.com/settings/tokens) with the scope `read:packages` only.
2. In the `~/.npmrc` of the user who installs, write these two lines as they are, `${…}` included:

   ```ini
   @jbwittner:registry=https://npm.pkg.github.com
   //npm.pkg.github.com/:_authToken=${SHEPOD_NPM_TOKEN}
   ```

3. Install the version of the same commit as the core, such as `0.1.0-main-c33cae7`:

   ```bash
   read -rs SHEPOD_NPM_TOKEN && export SHEPOD_NPM_TOKEN    # paste the token, then Enter
   npm install --global @jbwittner/shepod-agent@<version>
   unset SHEPOD_NPM_TOKEN
   ```

4. Give it [its variables](configuration.md), then run `shepod-agent`.

The token only serves the installation: do not leave it where the agent runs, since its commands could read it. In a `Dockerfile`, pass it as a [build secret](https://docs.docker.com/build/building/secrets/), never as an `ARG`.

| You see                 | Do this                                                             |
| ----------------------- | ------------------------------------------------------------------- |
| `E404` from `npmjs.org` | the first line of `~/.npmrc` is missing, or belongs to another user |
| `E401`                  | the token is missing, wrong or expired                              |
| `E403`                  | the token lacks the scope `read:packages`                           |

## Build the images locally

To try a change, or a commit that is not published. From a clone:

```bash
git clone https://github.com/jbwittner/shepod.git
cd shepod/deploy/compose
./init-secrets.sh demo
docker compose up -d --build
```

- `compose.override.yaml`, which only the clone has, tells Docker Compose to build. The images get the tag `dev`.
- Leave `SHEPOD_VERSION` out of this `.env`: your build would take the name of a published version.
- The [Claude token](#give-the-agent-its-claude-token) goes into this `.env` too.
- To use the published images from a clone, set `SHEPOD_VERSION`, then ignore the override:

  ```bash
  docker compose -f compose.yaml up -d
  ```

## Stop, update, remove

| I want to…                           | Command                  |
| ------------------------------------ | ------------------------ |
| stop, and keep everything            | `docker compose down`    |
| delete everything, database included | `docker compose down -v` |

**Update the core first:** it accepts agents of the previous version, but refuses newer ones.

If your agents have no `SHEPOD_PROVIDER` yet, follow [this section](#update-to-the-provider-of-an-agent) instead of these steps. If your `compose.yaml` has no `SHEPOD_HTTP_ADDRESS` yet, [stop everything first](#update-to-the-fixed-addresses-of-the-core).

1. [Back up the database](#back-up-and-restore). Then choose a newer tag, and replace `SHEPOD_VERSION` in `.env`.
2. Download `compose.yaml` and `init-secrets.sh` again, from the new tag. Put back the agents you added to `compose.yaml`: their token in `SHEPOD_CORE_TOKENS`, their service and their volume.
3. For an agent with its own image, [build this image again](#an-agent-with-its-own-image-or-installed-with-npm).
4. Update the core, then the agents:

   ```bash
   ./init-secrets.sh demo                  # adds the new secrets, keeps the others
   docker compose up -d --wait core
   docker compose up -d
   ```

5. Update the agents [installed with npm](#an-agent-with-its-own-image-or-installed-with-npm).

The core can be updated while the agents work: they go on, and send the rest once it is back. Updating an agent ends its messages in progress.

**One exception: the version that brings this.** An agent from before it cannot go on after the restart of the core, so let the messages in progress end first. Until you update it too, it is shown as "needs updating", and takes no message.

With a [local build](#build-the-images-locally), replace steps 1 and 2 with `git pull`, and add `--build` to both `up` commands.

### Update to the fixed addresses of the core

A `compose.yaml` that sets `SHEPOD_HTTP_ADDRESS` changes two networks, which Docker cannot do while the agents use them. When you update from one without it, run this once, before step 4:

```bash
docker compose down      # without -v: your conversations and the agents' disks stay
```

Otherwise the core does not start: `no configured subnet contains IP address`. If Docker says `Pool overlaps with other one on this address space`, set another [`SHEPOD_NETWORK_PREFIX`](configuration.md#docker-compose-only).

### Update to the provider of an agent

Each agent now says which provider runs it, and with which default model. When you update from a version without `SHEPOD_PROVIDER`, keep this order:

1. **Edit the files.** Nothing changes yet for what runs:
   - `.env`: the new tag in `SHEPOD_VERSION`. If a `profile.yaml` named a model for `demo`, write it in `SHEPOD_MODEL`, by its full name.
   - `compose.yaml` and `init-secrets.sh`: download them again, from the new tag. This `compose.yaml` sets both variables for `demo`.
   - The agents that you added: put back their token in `SHEPOD_CORE_TOKENS`, their service and their volume, with two more variables, and the model that their `profile.yaml` named:

     ```yaml
     SHEPOD_PROVIDER: claude-code
     SHEPOD_MODEL: claude-opus-5-6
     ```

   - For an agent with its own image, [build this image again](#an-agent-with-its-own-image-or-installed-with-npm).

2. **Update the core, and only the core.** The first command is for the [new addresses](#update-to-the-fixed-addresses-of-the-core), and also stops the agents:

   ```bash
   docker compose down                     # without -v
   ./init-secrets.sh demo                  # adds the new secrets, keeps the others
   docker compose up -d --wait core
   ```

   Stop here, and sign in: your conversations are there, and each agent is offline.

3. **Then the agents,** with those [installed with npm](#an-agent-with-its-own-image-or-installed-with-npm):

   ```bash
   docker compose up -d
   ```

4. **Last, your configuration repository,** if you have one: [move it to version 2](profiles.md#from-version-1). The new core reads version 2 only, and the old one version 1 only.

With a [local build](#build-the-images-locally), `git pull` replaces the new tag and the downloads, and both `up` commands take `--build`.

Your conversations stay. Until an agent has gone through every step, it takes no message, and the web screen says why:

| You see                                                 | What is left to do                             |
| ------------------------------------------------------- | ---------------------------------------------- |
| "needs updating", or "offline" for an agent older still | step 3: it still runs the old image or package |
| "not ready", with the name of a variable                | set this variable, then step 3 again           |
| "`shepod.yaml` is in version 1: …"                      | step 4; it is then used within a minute or so  |

### An agent with its own image, or installed with npm

A new `SHEPOD_VERSION` does not update these agents.

**With [its own image](#extend-the-agent-image),** before the first `docker compose up`:

1. Write the new tag in the `FROM` line of its `Dockerfile`.
2. Build it, under a new tag: `docker build -t my-agent:<tag> .`
3. Write this name in `image:`, in the agent's service of `compose.yaml`.

With a [local build](#build-the-images-locally), run `docker compose build` first: your image starts from `shepod-agent:dev`, which must already be the new one.

**Installed with npm,** once the core is updated:

1. [Install the new version](#install-an-agent-with-npm), the one of the same commit as the core.
2. Give it the new variables, such as `SHEPOD_PROVIDER` and `SHEPOD_MODEL`, where its other variables are.
3. Restart it.

## Back up and restore

**Back up the database** before each update: it holds your conversations.

```bash
docker compose exec -T postgres pg_dump --username=shepod shepod > shepod.sql
```

**It also holds the files attached to the messages,** which take about twice their size there: 20 screenshots of 500 kB a week make about 1 GB a year.

This file does not hold the agents' disks, where their files and their memory of the conversations are. Without its disk, an agent starts over, and the web screen says so. Keep a copy of `.env` too, in a safe place: it holds your secrets.

**A backup keeps the conversations deleted since.** To get rid of one for good, delete the backups that hold it too. Restoring one brings back the messages, but not the files of the agent.

**Restore it** into an empty database, with the core stopped:

> [!WARNING]
> Never load the file into a database that the core has already opened: the titles come back **without the messages**, and `psql` still ends without an error.

These commands **replace the conversations that are there now**. Use the version of Shepod that made the backup, or a newer one.

```bash
docker compose up -d --wait postgres
docker compose stop core
docker compose exec -T postgres dropdb --username=shepod --force shepod
docker compose exec -T postgres createdb --username=shepod shepod
docker compose exec -T postgres psql --username=shepod --quiet --single-transaction --set=ON_ERROR_STOP=1 shepod < shepod.sql
```

If the last command shows an error, nothing was restored: take another backup, and start again from `dropdb`. Otherwise:

```bash
docker compose up -d
```

## Known limits

- **After a restart of an agent,** the message in progress fails, and those that wait too: send them again. A restart of the core keeps them.
- **After 15 minutes without a connection** between the core and an agent, the agent stops its work, and its messages fail.
- **A question cannot be answered while its agent is offline.** It stays open, but its time limit goes on.
- **`/clear` does not make Claude forget.** Start a new conversation.
- **A deletion needs an agent up to date.** An older one keeps the folder of [a deleted conversation](interface.md#delete-a-conversation) until you update it.
- **Nothing runs after the answer.** With Claude, a command is stopped after 2 minutes by default, 10 at most.
- **Five open conversations per browser,** one per tab, over HTTP/1.1. A reverse proxy with HTTP/2 removes this limit.
- **An agent's disk is its memory.** Without it, the agent forgets its conversations; the web screen still shows them. A Codex agent also loses its login.

## Published images and packages

Every day at 3:07, Paris time, the latest commit of `main` is published, if it is not already. A maintainer can also publish it at any time:

| What                                                              | Version                 |
| ----------------------------------------------------------------- | ----------------------- |
| `ghcr.io/jbwittner/shepod-core`, `ghcr.io/jbwittner/shepod-agent` | `main-<UTC date>-<sha>` |
| npm: `@jbwittner/shepod-agent`, `@jbwittner/shepod-common`        | `<version>-main-<sha>`  |

The images and the npm packages of a commit are published together. The npm packages are on the GitHub registry: see [Install an agent with npm](#install-an-agent-with-npm).

- **Not every commit has a version:** only the latest one of the day, or one published by hand.
- **The documentation on `main` may be ahead of the images,** by a day or so. GitHub may also delay or drop a daily run: the next one catches up.
- **GitHub turns off the daily run** after 60 days without activity in the repository. A maintainer turns it on again in the Actions tab.
