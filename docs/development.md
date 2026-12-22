# Getting started to develop

This guide takes you from a fresh machine to a running Shepod built from sources, then to a merged pull request. The rules every change follows are in [AGENTS.md](../AGENTS.md); read its "Coding rules" before your first change.

## 1. Install the tools

- **Node 24 or later** (`node --version`).
- **pnpm**, at the version pinned by `packageManager` in `package.json`. Either:
  - let Node's corepack provide it: `corepack enable pnpm`;
  - or install pnpm with your package manager (Homebrew, Nix…). Check with `pnpm --version` from the repository: it must print the pinned version. See [Tips](tips.md#pnpm) if it does not.
- **Docker**, to run Postgres in development (`pnpm dev`), the core's Postgres tests (`pnpm check` needs it), to build the images or to run Docker Compose.
- **VS Code** is optional; the repository recommends the ESLint and Prettier extensions (`.vscode/extensions.json`): Prettier formats on save, and ESLint fixes on save.

## 2. Install the workspace

```bash
git clone https://github.com/jbwittner/shepod.git
cd shepod
pnpm install
pnpm check
```

`pnpm check` runs the lint, the module boundaries, the duplicate versions check, the typecheck, the tests and the build. If it passes, your machine is ready.

## 3. Run Shepod from sources

The core, an agent and the front end run with Node, from this clone; only Postgres runs in Docker, from `compose.dev.yaml`. Nothing to install and no secret to create.

### The dev.env files

The core and the agent each load their environment from a `dev.env` file in their folder, `packages/core/dev.env` and `packages/agent/dev.env` (`node --env-file-if-exists` in their `dev` script). Both are ignored by git:

- the first `pnpm dev`, `pnpm dev:core` or `pnpm dev:agent` creates a missing one from the `dev.env.example` next to it (`scripts/dev-env.ts`), and never touches an existing one;
- edit your `dev.env` to change a port or add an agent; a variable set in the shell wins over the file, for a single run (`SHEPOD_HTTP_PORT=9080 pnpm dev:core`);
- the `dev.env.example` files are committed and **kept up to date**: a change that adds or renames a variable of the core or the agent updates them in the same commit.

The examples hold fixed development values, which protect nothing: the Postgres password of `compose.dev.yaml`, the access token `dev-front-token-demo` of the sign-in page, and the token `dev-token-demo` of the agent `demo`. After an update that changes an example, compare it with your `dev.env`, or delete your `dev.env` to start again from the example.

### Start everything

```bash
pnpm dev
```

It creates the missing `dev.env` files, starts Postgres and waits until it answers, then runs the core, the agent `demo` and the front end together, each line of output prefixed by its command. `Ctrl+C` stops the three; Postgres keeps running in the background.

| Module | Ports                                | Reload                                                         |
| ------ | ------------------------------------ | -------------------------------------------------------------- |
| core   | 8080 (API), 8081 (agents' WebSocket) | restarts on each change (`node --watch`)                       |
| agent  | 8082 (status API)                    | restarts on each change (`node --watch`)                       |
| front  | the Vite port shown in its terminal  | hot reload; `/api`, `/livez`, `/readyz` go to the core on 8080 |

Open the front end at the address Vite prints (by default <http://localhost:5173>). No build is needed between modules: each one reads the others' TypeScript sources directly. The core and the agent use NestJS decorators, which Node cannot run on its own: their `dev` script compiles them on the fly with SWC (`scripts/register-swc.ts`).

### One piece at a time

For example each in its own terminal:

| Command            | What it does                                                              |
| ------------------ | ------------------------------------------------------------------------- |
| `pnpm dev:db`      | starts Postgres on `127.0.0.1:5432` and waits until it answers            |
| `pnpm dev:core`    | runs the core with `packages/core/dev.env`                                |
| `pnpm dev:agent`   | runs the agent with `packages/agent/dev.env`: `demo`, on `localhost:8081` |
| `pnpm dev:front`   | runs the front end's dev server                                           |
| `pnpm dev:db:stop` | stops Postgres; its data stays in the `shepod-dev_postgres-data` volume   |

Check that the agent is connected: sign in on the front end with `dev-front-token-demo`, and it lists `demo` as `online`. With curl, sign in first and keep the session cookie, then read the agents:

```bash
curl -c "${TMPDIR:-/tmp}/shepod-cookies.txt" -H "Origin: http://localhost:8080" -H "Content-Type: application/json" -d '{"token":"dev-front-token-demo"}' http://localhost:8080/api/session
```

```bash
curl -b "${TMPDIR:-/tmp}/shepod-cookies.txt" http://localhost:8080/api/agents
```

```bash
curl -H "Authorization: Bearer $SHEPOD_CORE_TOKEN" http://localhost:8082/status
```

For the last one, set `SHEPOD_CORE_TOKEN` in your shell to the agent's token first, the one of `packages/agent/dev.env`. `/api/agents` lists `demo` as `online`; `/status` shows `"state":"connected"`. Without Postgres, the core still starts: its `/readyz` answers 503 `database_unavailable`, and the rest works.

- **Ports:** they must be free. Stop a Docker Compose installation of Shepod first (`docker compose down` in `deploy/compose/`), since it publishes the core on 8080, and any Postgres already listening on 5432.
- **Talk to the agent:** without a Claude token, `demo` is `online` but not ready, and refuses messages. To run real turns, add `SHEPOD_CLAUDE_OAUTH_TOKEN` to `packages/agent/dev.env` and restart the agent. Think first: this agent runs outside any container, so Claude acts on **your machine**, with your rights, without asking. Prefer [Docker Compose](installation.md#give-the-agent-its-claude-token) for real conversations.
- **Another agent:** add its entry to `SHEPOD_CORE_TOKENS` in `packages/core/dev.env` (`demo=dev-token-demo,other=dev-token-other`) and restart the core, then start the agent with its own name, token and port: `SHEPOD_AGENT_NAME=other SHEPOD_CORE_TOKEN=dev-token-other SHEPOD_HTTP_PORT=8083 pnpm dev:agent`.
- **Start over with an empty database:** `docker compose --file compose.dev.yaml down -v`.

All variables are listed in the [configuration guide](configuration.md).

## 4. Everyday commands

```bash
pnpm format      # fix formatting and import order, Markdown, YAML and Svelte included
pnpm check       # everything the CI checks; must pass before a commit
pnpm --filter @jbwittner/shepod-core test                 # one module's tests
pnpm --filter @jbwittner/shepod-core exec vitest run test/agents/registry/accept.test.ts -t "second instance"   # one test
```

## 5. Make a change

1. **Branch from `main`.** `main` is the only long-lived branch, and nothing is pushed to it directly.
2. **Test first.** Write the failing test, see it fail for the expected reason, then write the code. Tests live in each module's `test/` folder, one `<method>.test.ts` per tested method (see [AGENTS.md](../AGENTS.md)). No test calls Claude: the driver's tests replay the exchanges recorded in `packages/agent/test/recordings/`.
3. **Check.** `pnpm format`, then `pnpm check`.
4. **Commit** with a [Conventional Commits](https://www.conventionalcommits.org/) message, in English: `feat: …`, `fix: …`, `docs: …`, `ci: …`, `chore: …`.
5. **Open a pull request to `main`.**

## 6. What the CI does

The workflow is in `.github/workflows/ci.yml`:

- `verify` runs `pnpm check` and gitleaks on every pull request and every push to `main`.
- `publish` runs after it. On a pull request it is a dry run: it builds the images and packs the npm packages. On `main`, it pushes the images and publishes the npm packages (see [Installation](installation.md#published-images-and-packages)).
- A new push cancels the `verify` in progress; a `publish` in progress on `main` always finishes.

Next: the [architecture](architecture.md) of the modules, and the [tips](tips.md).
