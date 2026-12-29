# Development

From a fresh machine to a merged pull request. Read the "Coding rules" of [AGENTS.md](../AGENTS.md) before your first change.

## Set up

You need **Node 24+**, **pnpm** (`corepack enable pnpm`) and **Docker**, for Postgres and the tests.

```bash
git clone https://github.com/jbwittner/shepod.git
cd shepod
pnpm install
pnpm check      # passes? your machine is ready
```

## Run

```bash
pnpm dev
```

Open the address Vite prints, usually <http://localhost:5173>, and sign in with `dev-front-token-demo`.

```mermaid
flowchart LR
    front["front<br/>Vite :5173"] -->|"/api"| core["core<br/>:8080, :8081"]
    agent["agent demo<br/>:8082"] --> core
    core --> db[("Postgres in Docker<br/>:5432")]
```

Every change reloads by itself, and no build is needed between modules. `Ctrl+C` stops everything but Postgres.

| Command          | What it runs                                                 |
| ---------------- | ------------------------------------------------------------ |
| `pnpm dev:db`    | Postgres; `pnpm dev:db:stop` stops it, and keeps its data    |
| `pnpm dev:core`  | the core                                                     |
| `pnpm dev:agent` | the agent `demo`, with [a home of its own](#the-agents-home) |
| `pnpm dev:front` | the front end                                                |

> **Ports must be free.** Stop a Docker Compose installation of Shepod first: it uses 8080 too.

### The `dev.env` files

`packages/core/dev.env` and `packages/agent/dev.env` hold the [variables](configuration.md). The first run creates them from `dev.env.example`; git ignores them.

```bash
SHEPOD_HTTP_PORT=9080 pnpm dev:core     # the shell wins over the file, for one run
```

After an update that changes an example, delete your `dev.env` to start again from it. To keep the values you added, copy the missing variables instead: a `packages/agent/dev.env` without `SHEPOD_PROVIDER` and `SHEPOD_MODEL` leaves the agent "not ready".

### Talk to the agent

Without a Claude token, `demo` is online but takes no message. To run real turns, add `SHEPOD_CLAUDE_OAUTH_TOKEN` to `packages/agent/dev.env`, or [make it a Codex agent](installation.md#run-from-sources).

> **Careful:** this agent runs outside any container. Claude or Codex would act on **your machine**, with your rights, without asking. Prefer [Docker Compose](installation.md).

### The agent's home

From sources, the agent's disk is `~/.shepod-dev/<agent>`, a folder of your home that `pnpm dev` and `pnpm dev:agent` create. So it does not pick up your logins, such as Codex's: `CODEX_HOME` is emptied, whether your shell or `dev.env` sets it, and the `CLAUDE_CONFIG_DIR` of your shell is left out. This is **not a sandbox**: the agent still has your rights, and can read your home by its full path.

- **The agent's name** comes from your shell's `SHEPOD_AGENT_NAME`, else `demo`: a name that you change only in `dev.env` keeps the home of `demo`.
- **Older sessions** of an agent that ran in your own home stay there, in `~/sessions/` and `~/.claude/`: the agent no longer finds them.

`HOME` has no effect in `dev.env`: the shell always sets it, and wins.

### Add a second agent

1. In `packages/core/dev.env`, then restart the core:

   ```bash
   SHEPOD_CORE_TOKENS=demo=dev-token-demo,other=dev-token-other
   ```

2. Start it, with its own name, token and port:

   ```bash
   SHEPOD_AGENT_NAME=other SHEPOD_CORE_TOKEN=dev-token-other \
     SHEPOD_HTTP_PORT=8083 SHEPOD_PROVIDER=claude-code SHEPOD_MODEL=claude-sonnet-5-6 pnpm dev:agent
   ```

What you leave out, such as the Claude token, comes from the same `packages/agent/dev.env`.

## Test

| I want to…       | Command                                                                   |
| ---------------- | ------------------------------------------------------------------------- |
| check everything | `pnpm check`                                                              |
| fix the format   | `pnpm format`                                                             |
| test one module  | `pnpm --filter @jbwittner/shepod-core test`                               |
| run one test     | `pnpm --filter @jbwittner/shepod-core exec vitest run <file> -t "<name>"` |
| watch            | `pnpm --filter @jbwittner/shepod-core exec vitest`                        |

One file per tested method:

```
src/agents/registry.ts                  ← class AgentRegistry
test/agents/registry/accept.test.ts     ← its method accept()
```

No test calls Claude nor Codex: they replay the exchanges of `packages/agent/test/recordings/`, or use a fake Codex.

Three checks run the real programs against a fake API, without any account. `pnpm check` leaves them out, and the CI runs `check:codex` and `check:questions` on every pull request: run each one yourself after a new version of its program, or a change of its files.

| Command, after `pnpm --filter @jbwittner/shepod-agent` | Checks                                                                                       | Its files                                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `check:codex`                                          | Codex: turns, stops, questions, login and its renewal, untrusted repositories                | `drivers/` except `claude*.ts`, `disk-lock.ts`, `question-desk.ts`, `turn-runner.ts`                      |
| `check:questions`                                      | the questions of Claude Code, and what its commands print                                    | `claude-options.ts`, `claude-profile.ts`, `claude-questions.ts`, `claude-commands.ts`, `question-desk.ts` |
| `check:attachments`                                    | an image attached to a message reaches Claude Code's model, and any other file is only named | `claude.ts`, `attachment-text.ts`                                                                         |

`check:codex renewal` runs only the cases whose name holds "renewal".

With a new version of Codex, change the one written in [Installation](installation.md#installed-with-npm) too.

## Propose a change

1. Branch from `main`.
2. Write the test, see it fail, then write the code.
3. Run `pnpm format`, then `pnpm check`.
4. Commit with a [Conventional Commits](https://www.conventionalcommits.org/) message, in English: `fix: keep the draft when the connection drops`.
5. Open a pull request to `main`.

The CI then runs:

| Job          | On a pull request                                                  | On a push to `main` | Every day at 3:07 (Paris), or by hand                                                  |
| ------------ | ------------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------- |
| `plan`       | names the versions                                                 | the same            | also looks for them on the registries, and skips the other jobs when all are published |
| `verify`     | `pnpm check`, a scan for secrets, and a start of the packed agent  | the same            | the same                                                                               |
| `providers`  | the two checks with the real Claude Code and the real Codex        | the same            | the same                                                                               |
| `deployment` | builds the images, starts them with Docker Compose, and scans them | the same            | the same                                                                               |
| `publish`    | packs the packages, no push                                        | skipped             | [publishes the images and packages](installation.md#published-images-and-packages)     |

A merge publishes nothing. To publish at once, for example an urgent fix: **Actions**, **CI**, **Run workflow**, on `main`. Any other branch is refused.

## Common tasks

- **Add a library:** its version in the catalog of `pnpm-workspace.yaml`, `"<name>": "catalog:"` in the module, then `pnpm install`.
- **Add a variable:** update `dev.env.example` and [Configuration](configuration.md) in the same commit.
- **Change a setting of `shepod.yaml` or `profile.yaml`:** write their [JSON Schemas](../schemas/) again with `pnpm --filter @jbwittner/shepod-core schemas`, then `pnpm format`. `pnpm check` fails while they differ from the code.
- **Change a message between the core and the agents:** raise `PROTOCOL_VERSION` if the current version is on `main` already, then write the contract again with `pnpm --filter @jbwittner/shepod-common contract`, then `pnpm format`.
- **Empty the database:** `docker compose --file compose.dev.yaml down -v`.
- **Build one image:** `docker build --target core -t ghcr.io/jbwittner/shepod-core:dev .`, or `--target agent`.

Next: the [architecture](architecture.md), and [troubleshooting](tips.md).
