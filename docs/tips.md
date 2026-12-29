# Troubleshooting

Start with the logs, one JSON object per line:

```bash
docker compose logs -f core agent-demo
```

## An agent does not answer

| You see                                      | Do this                                                                                                                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "not ready"                                  | correct what it names: often the [Claude token](installation.md#give-the-agent-its-claude-token), the [ChatGPT login](installation.md#a-codex-agent), or the [provider and model](configuration.md#provider-and-model) |
| "needs updating"                             | [update it](installation.md#stop-update-remove): its image is older than the core's                                                                                                                                    |
| "offline"                                    | check its name and token (below), and that only one instance runs. If it is too old, [update it](installation.md#stop-update-remove)                                                                                   |
| "This agent cannot be used: …"               | open the "Configuration" page, and fix the [repository](profiles.md#when-something-is-wrong)                                                                                                                           |
| it waits for you, but runs alone             | set [`SHEPOD_QUESTION_TIMEOUT`](configuration.md#questions-of-the-agent) to `0`: it never asks                                                                                                                         |
| "canUseTool will not be invoked" in its logs | ignore this warning of the SDK: it is false for a question, which still reaches you                                                                                                                                    |
| a new token is ignored                       | `docker compose up -d`: a `restart` keeps the old value                                                                                                                                                                |

The name and the token must match on both sides:

```yaml
SHEPOD_CORE_TOKENS: demo=the-token-of-demo # core
SHEPOD_AGENT_NAME: demo # agent
SHEPOD_CORE_TOKEN: the-token-of-demo # agent
```

The agent's status gives the last reason the core refused it. From sources, with its token in `SHEPOD_CORE_TOKEN`:

```bash
curl -H "Authorization: Bearer $SHEPOD_CORE_TOKEN" http://localhost:8082/status
```

## A message failed with "turn lost"

Its commands may already have changed something: look before you send it again. The messages that waited behind it fail with the same words, and never ran.

| You see                                                                                                                                                  | What happened                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| "The agent stopped, turn lost."                                                                                                                          | the agent was stopped or updated                                                                      |
| "The agent restarted, turn lost."                                                                                                                        | the agent crashed, or its machine restarted                                                           |
| "The agent did not come back within 15 minutes, turn lost."                                                                                              | the agent is off, or cannot reach the core: read its logs                                             |
| "The agent no longer runs this turn, turn lost."                                                                                                         | the agent gave it up after 15 minutes apart, or [needs an update](installation.md#stop-update-remove) |
| "The agent could not take this turn, turn lost.", or "The core could not give this turn to its agent, turn lost."                                        | read the logs of both                                                                                 |
| "The connection to the core was lost for too long, turn stopped."                                                                                        | the agent had too much to keep during the cut (16 MiB)                                                |
| "The agent … is offline.", "… needs an update to run turns.", "The configuration repository has not been read yet." or "… has not given its models yet." | the message waited 15 minutes for this, and never started: correct it, then send the message again    |

## A file is refused

| You see                                                                                                | Do this                                                                                                             |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| "This file is too large for the core, or for a proxy before it."                                       | under 10 MB, it is the proxy: [raise its limit](configuration.md#behind-a-reverse-proxy)                            |
| "This file cannot be read, or the core cannot be reached."                                             | attach files, not a folder. Attach it again if it changed since you chose it                                        |
| "This file did not arrive whole: it has 2 minutes. …"                                                  | attach it again, on a faster network, or a smaller file                                                             |
| "The file … is already in another conversation, …"                                                     | look in the list: the conversation may have started although its answer was lost                                    |
| "no longer in Shepod. Remove it, then attach it again."                                                | a file that is not sent is deleted after 7 days                                                                     |
| "This agent is too old to receive files: update it."                                                   | [update it](installation.md#stop-update-remove): it takes the messages without files meanwhile                      |
| "The file … could not be received: the core, or a proxy before it, does not serve files on this port." | update the core, or let plain HTTP reach its [port 8081](configuration.md#behind-a-reverse-proxy) through the proxy |
| "The file … could not be received: the disk of the agent refused it (…)."                              | free some space on the agent's disk: `ENOSPC` says that it is full                                                  |

## A Codex agent does not answer

The commands name the service `agent-codex`: replace it with yours.

| You see                                                     | Do this                                                                                                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| "ChatGPT login: run …", or "new ChatGPT login, …"           | [log in](installation.md#a-codex-agent): `docker compose exec agent-codex codex login --device-auth`. No restart is needed                |
| "ChatGPT login in place of the API key: …"                  | the same: an API key would be billed by usage                                                                                             |
| "disk already in use by another instance of this agent"     | stop the other one, or give each agent [its own disk](installation.md#its-login-lives-on-its-disk). This one takes over within 10 seconds |
| "~/.shepod cannot be used, see the logs"                    | read the `reason` of `the disk was not locked`: often a full disk, or a volume that the user of the agent (`node`, 1000) cannot write     |
| "codex does not start: see the logs of this agent"          | read the `reason` of `codex did not start: tried again`: often `~/.codex` that cannot be written. The agent tries again by itself         |
| "Codex settings of this machine to remove: /etc/codex"      | [remove them](installation.md#the-settings-of-codex), or run the agent in a container                                                     |
| "The settings of Codex could not be written in ~/.codex. …" | free some space, or give the folder back to the user of the agent, then send the message again                                            |
| "The ChatGPT login changed: Codex waits for the turns …"    | let the turns in progress end, answer their questions or stop them: Codex then restarts with the login of the disk                        |
| "Codex is still starting. Try again in a moment."           | send the message again. If it lasts, read the logs of the agent                                                                           |
| "Codex could not check the ChatGPT account. …"              | check the network of the agent, and its proxy if it has one, then send the message again. No new login is needed for this                 |
| "Codex could not read its models, …"                        | the same: an agent with a [profile](profiles.md) checks the effort of this profile against them                                           |
| "Codex lost the network."                                   | check the network too: Codex tried again for 2 minutes, then the turn failed                                                              |
| "A command of this turn may still run in the agent."        | look at what it does, with `docker compose top agent-codex`. `docker compose restart agent-codex` ends it, with the turns in progress     |
| "The former turn of this conversation has not ended yet. …" | try again in a moment. If it lasts, `docker compose restart agent-codex`, which ends the turns in progress                                |

## The core does not start

| You see                                         | Do this                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| `core cannot start`                             | fix the variable that the log names                                         |
| `/readyz` answers `database_unavailable`        | start Postgres: `docker compose ps postgres`, or `pnpm dev:db` from sources |
| `database connection failed`, with code `28P01` | wrong password: restore the previous `POSTGRES_PASSWORD`                    |

Postgres reads its password only when its volume is created. If the old one is lost, `docker compose down -v` starts again, and **deletes everything**.

A restored conversation has a title but no message? The backup was loaded into a database that the core had already opened: [restore it again](installation.md#back-up-and-restore).

## In the browser

| You see                               | Do this                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| the sign-in does not last             | use HTTPS, `localhost` or `127.0.0.1`                                               |
| sending fails with 403 behind a proxy | [keep the `Host` header](configuration.md#behind-a-reverse-proxy)                   |
| a file is refused                     | see [above](#a-file-is-refused)                                                     |
| everything hangs with many tabs       | keep five open conversations at most, or use [HTTP/2](installation.md#known-limits) |
| no data, from sources                 | start the core on port 8080                                                         |

## In development

| You see                                | Do this                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm: command not found`              | `corepack enable pnpm`; if Node is read-only (Nix), add `--install-directory ~/.local/bin` |
| the wrong pnpm version                 | use corepack: it reads `packageManager` in `package.json`                                  |
| the Postgres tests fail                | start Docker                                                                               |
| `pnpm lint` fails on Markdown or YAML  | `pnpm format`                                                                              |
| `Nest can't resolve dependencies of …` | import the class as a value, not with `import type`                                        |
| ESLint reports a floating promise      | await it, or mark it `void` if nothing waits for it                                        |

## Look into the database

```bash
docker compose exec postgres psql --username=shepod shepod
```
