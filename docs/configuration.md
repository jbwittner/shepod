# Configuration

Everything is an environment variable, read **once at startup**: after a change, recreate the containers. Only the [file of the agents' tokens](#add-an-agent-without-a-restart) is read again.

| You run with                         | Where to set them                                    |
| ------------------------------------ | ---------------------------------------------------- |
| Docker Compose                       | `.env`, next to `compose.yaml`, and `compose.yaml`   |
| [sources](development.md), with Node | `packages/core/dev.env` and `packages/agent/dev.env` |

## Core

| Variable                          | Secret | Default                   | Meaning                                                                                                |
| --------------------------------- | ------ | ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `SHEPOD_DATABASE_URL`             | yes    | required                  | Postgres: `postgres://user:password@host:5432/name`                                                    |
| `SHEPOD_FRONT_TOKEN`              | yes    | required                  | password of the sign-in page, 16 to 1024 characters                                                    |
| `SHEPOD_CORE_TOKENS`              | yes    | no agent                  | the agents: `demo=<token>,researcher=<token>`, at least 12 characters each, all different              |
| `SHEPOD_CORE_TOKENS_FILE`         | no     | none                      | path of a [file](#add-an-agent-without-a-restart) of the same entries, instead of `SHEPOD_CORE_TOKENS` |
| `SHEPOD_CONFIG_REPOSITORY_URL`    | no     | none                      | `https://` address of the [profiles' repository](profiles.md)                                          |
| `SHEPOD_CONFIG_REPOSITORY_BRANCH` | no     | `main`                    | its branch                                                                                             |
| `SHEPOD_CONFIG_REPOSITORY_TOKEN`  | yes    | none                      | reads it, when it is private                                                                           |
| `SHEPOD_HTTP_PORT`                | no     | `8080`                    | web screen and API                                                                                     |
| `SHEPOD_HTTP_ADDRESS`             | no     | every address             | the only IP address where they [listen](#one-address-per-port)                                         |
| `SHEPOD_AGENT_PORT`               | no     | `8081`                    | the agents' WebSocket                                                                                  |
| `SHEPOD_AGENT_ADDRESS`            | no     | every address             | the only IP address where it [listens](#one-address-per-port)                                          |
| `SHEPOD_STATIC_DIR`               | no     | `/app/front` in the image | built front end; without it, only the API is served                                                    |

### One address per port

An agent runs any command, so it should not reach the web screen's API. On a core with two networks, set `SHEPOD_HTTP_ADDRESS` to its address on yours, and `SHEPOD_AGENT_ADDRESS` to its address on the agents'. Each takes one IP address, not a name.

- **Docker Compose** sets both, on fixed addresses: see [`SHEPOD_NETWORK_PREFIX`](#docker-compose-only).
- **A health check** must then call this address: `127.0.0.1` no longer answers.
- **The access token stays the last barrier.** An agent may still find another way to the published port, see [what an agent can do](installation.md#what-an-agent-can-do).

### Add an agent without a restart

A restart of the core keeps the turns in progress, but nobody can use the web screen meanwhile. To avoid it, put the entries of `SHEPOD_CORE_TOKENS` in a file, and give its path in `SHEPOD_CORE_TOKENS_FILE`. Set one or the other, not both.

- **Read again each time an agent connects.** A refused agent tries again by itself, at most 30 seconds later: add it to the file, and it comes online.
- **An agent already connected is never cut.** A removed agent, or a replaced token, is refused at the next connection: stop the agent too.
- **A file that is missing or malformed** stops the core at startup. Later, the core keeps the last tokens and logs the error.
- **On Kubernetes**, mount the Secret as a volume, **without `subPath`**: a file mounted with it never changes.

## Agent

| Variable                    | Secret | Default                | Meaning                                                                                                                 |
| --------------------------- | ------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SHEPOD_AGENT_NAME`         | no     | required               | its name in `SHEPOD_CORE_TOKENS`                                                                                        |
| `SHEPOD_CORE_TOKEN`         | yes    | not ready without it   | its token in `SHEPOD_CORE_TOKENS`                                                                                       |
| `SHEPOD_PROVIDER`           | no     | not ready without it   | whose agent runs the turns: `claude-code` or `codex`, its [provider](#provider-and-model)                               |
| `SHEPOD_MODEL`              | no     | not ready without it   | the default [model](#provider-and-model), by its full name, such as `claude-opus-5-6` or `gpt-6.3-astra`                |
| `SHEPOD_CLAUDE_OAUTH_TOKEN` | yes    | for `claude-code` only | your Claude token, from `claude setup-token`: `claude-code` is not ready without it, and `codex` with it                |
| `SHEPOD_OPENAI_API_KEY`     | yes    | must not be set        | the credential of no provider here: with it, the agent is [not ready](#provider-and-model)                              |
| `SHEPOD_CORE_URL`           | no     | `ws://localhost:8081`  | the core's WebSocket: with a wrong address, the agent is not ready                                                      |
| `SHEPOD_HTTP_PORT`          | no     | `8082`                 | its status API                                                                                                          |
| `SHEPOD_QUESTION_TIMEOUT`   | no     | `300`                  | how long a [question](#questions-of-the-agent) waits for you                                                            |
| `CODEX_HOME`                | no     | none                   | read by Codex. A `codex` agent refuses it; a `claude-code` one looks there for a login [to remove](#provider-and-model) |

### Provider and model

Both variables are **required**: no default chooses an account or a model for you. When one is missing or wrong, the agent starts but is not ready: `/readyz` answers 503 and says what to correct.

- `SHEPOD_MODEL` takes a full name: an alias such as `opus`, or the model of another provider, is refused.
- **An agent holds the credential of its own provider only,** since its commands could read another one. It is not ready until you remove the others. After a change of a variable, recreate the container; once a file is deleted, the agent is ready without a restart.
- **Whatever the provider,** remove the `SHEPOD_OPENAI_API_KEY` variable.
- **A `claude-code` agent** needs `SHEPOD_CLAUDE_OAUTH_TOKEN`. Remove:
  - a Codex login on its disk, `~/.codex/auth.json`, or `$CODEX_HOME/auth.json` when `CODEX_HOME` is set. Run [from sources](development.md#the-agents-home) with `pnpm dev`, the agent has a home of its own, so your own login stays apart.
- **A `codex` agent** needs a [ChatGPT login](installation.md#a-codex-agent), made in the agent itself. Remove:
  - the `SHEPOD_CLAUDE_OAUTH_TOKEN` variable;
  - a Claude Code login on its disk, `~/.claude/.credentials.json`, or `$CLAUDE_CONFIG_DIR/.credentials.json` when `CLAUDE_CONFIG_DIR` is set;
  - the `CODEX_HOME` variable: `codex login` would follow it, and the agent only reads `~/.codex`. An empty one counts as unset.

### Questions of the agent

During a turn, an agent may ask you a question. `SHEPOD_QUESTION_TIMEOUT` says how long it waits for your answer:

| Value           | What happens                                  |
| --------------- | --------------------------------------------- |
| `30` to `86400` | seconds to wait, then the agent decides alone |
| `0`             | the agent never waits: it decides at once     |
| `never`         | it waits until you answer or stop the turn    |

With any other value, the agent starts but is not ready: `/readyz` answers 503 and says what to correct.

**A long wait can be lost,** above all with `never`: the turn stays open as long as the question. If the agent restarts, or stays more than 15 minutes without the core, the turn fails, its question closes, and the messages that wait behind it fail too: send a new message. A restart of the core or a shorter cut keeps the question open.

### Variables passed on to Claude

**The agent's other variables reach Claude,** and its commands. For example, a proxy or a certificate:

```yaml
environment:
  HTTPS_PROXY: http://proxy.lan:3128
  NODE_EXTRA_CA_CERTS: /certs/company.pem
```

- Those that would change the account or send the token elsewhere are removed: `ANTHROPIC_*` (except the model's), `CLAUDE_CODE_USE_*`, `CLAUDE_CODE_OAUTH_*`… Full list in [`claude-environment.ts`](../packages/agent/src/drivers/claude-environment.ts).
- `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN`, another provider's credentials, are removed too.
- `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` is always `1`.
- `CLAUDE_CONFIG_DIR`, if set, is where Claude keeps its sessions. A `codex` agent looks there for a login [to remove](#provider-and-model).
- Never set `NODE_TLS_REJECT_UNAUTHORIZED=0`: the token could go to anyone.

### Variables passed on to Codex

The agent's other variables reach Codex and its commands too, such as a proxy or a certificate.

- Those that start with `CODEX_`, `OPENAI_`, `ANTHROPIC_`, `SHEPOD_` or `CLAUDE_CODE_` are removed.
- Set them on the agent, never in `~/.codex/.env`: the agent [sets this file aside](installation.md#a-codex-agent).

## Docker Compose only

| Variable                  | Default             | Meaning                                                                                                                                                                                               |
| ------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`       | required            | goes into `SHEPOD_DATABASE_URL`                                                                                                                                                                       |
| `SHEPOD_HTTP_PORT`        | `8080`              | port on your machine, on `127.0.0.1`                                                                                                                                                                  |
| `SHEPOD_NETWORK_PREFIX`   | `10.213.80`         | first three numbers of the addresses of the core's networks: change it when another network of yours has them, or for a second Shepod on the same machine. Then run `docker compose down` and `up -d` |
| `SHEPOD_VERSION`          | `dev`               | tag of the images: a published one, or `dev` for a [local build](installation.md#build-the-images-locally)                                                                                            |
| `SHEPOD_IMAGE_PREFIX`     | `ghcr.io/jbwittner` | registry and owner of the images                                                                                                                                                                      |
| `SHEPOD_PROVIDER`         | `claude-code`       | the demo agent's [provider](#provider-and-model); with `codex`, set `SHEPOD_MODEL` too                                                                                                                |
| `SHEPOD_MODEL`            | `claude-opus-5-6`   | the demo agent's [default model](#provider-and-model)                                                                                                                                                 |
| `SHEPOD_QUESTION_TIMEOUT` | `300`               | the demo agent's [waiting time](#questions-of-the-agent) of a question                                                                                                                                |
| `GITHUB_TOKEN_DEMO`       | empty               | the demo agent's [GitHub token](installation.md#give-it-github), which it receives as `GH_TOKEN`                                                                                                      |

## How secrets are protected

- **Removed from the process** after startup, so that no child process inherits them. Only Claude's process gets the Claude token: the commands it runs may see it.
- **Still readable by the same user on Linux:** a command of the agent can read the variables that its process started with, in `/proc/<pid>/environ`, so its `SHEPOD_CORE_TOKEN` and, for `claude-code`, the Claude token.
- **Not protected from the conversation's folder:** for a Claude agent with every permission, a `.claude/settings.json` at its root can [send the Claude token elsewhere](installation.md#what-an-agent-can-do), despite the variables removed above.
- **Never quoted** in a log or an error, which name the variable only. The agent also removes the Claude token from what it sends.
- **Given to the commands on purpose:** `GH_TOKEN`, which `git` and `gh` need. The agent does not remove it from what it sends.
- **In a file**, the agents' tokens stay readable by the core's user: mount it read-only.
- **The ChatGPT login of a Codex agent** is a file of its disk, `~/.codex/auth.json`, which its commands can read. It goes to no log, and the agent removes its tokens from what it sends.
- **Still visible** to whoever can run `docker inspect`: protect access to Docker.
- **The repository's token** goes to `git` only, and only to the host of the address.

## Behind a reverse proxy

Keep the `Host` header: the core refuses a write whose `Origin` names another host.

```nginx
proxy_set_header Host $host;
client_max_body_size 11m;
```

The second line lets [files](interface.md#attach-files) of 10 MB through: nginx refuses more than 1 MB by default.

**For a proxy in front of the agents' port,** 8081, let ordinary HTTP requests through too, not only the WebSocket: the agents download the files of the messages there, under `/attachments/`.

The session lasts 30 days. Changing `SHEPOD_FRONT_TOKEN` signs everybody out.
