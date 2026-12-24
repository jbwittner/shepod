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
SHEPOD_CORE_TOKENS: demo=abc123 # core
SHEPOD_AGENT_NAME: demo # agent
SHEPOD_CORE_TOKEN: abc123 # agent
```

The agent's status gives the last reason the core refused it. From sources, with its token in `SHEPOD_CORE_TOKEN`:

```bash
curl -H "Authorization: Bearer $SHEPOD_CORE_TOKEN" http://localhost:8082/status
```

## The core does not start

| You see                                         | Do this                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| `core cannot start`                             | fix the variable that the log names                                         |
| `/readyz` answers `database_unavailable`        | start Postgres: `docker compose ps postgres`, or `pnpm dev:db` from sources |
| `database connection failed`, with code `28P01` | wrong password: restore the previous `POSTGRES_PASSWORD`                    |

Postgres reads its password only when its volume is created. If the old one is lost, `docker compose down -v` starts again, and **deletes everything**.

## In the browser

| You see                               | Do this                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| the sign-in does not last             | use HTTPS, `localhost` or `127.0.0.1`                                               |
| sending fails with 403 behind a proxy | [keep the `Host` header](configuration.md#behind-a-reverse-proxy)                   |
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
