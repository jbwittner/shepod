# Getting started to develop

This guide takes you from a fresh machine to a running Shepod built from sources, without Docker, then to a merged pull request. The rules every change follows are in [AGENTS.md](../AGENTS.md); read its "Coding rules" before your first change.

## 1. Install the tools

- **Node 24 or later** (`node --version`).
- **pnpm**, at the version pinned by `packageManager` in `package.json`. Either:
  - let Node's corepack provide it: `corepack enable pnpm`;
  - or install pnpm with your package manager (Homebrew, Nix…). Check with `pnpm --version` from the repository: it must print the pinned version. See [Tips](tips.md#pnpm) if it does not.
- **Docker**, for the core's Postgres tests (`pnpm check` needs it), to build the images or to run Docker Compose. Running Shepod from sources does not need it (section 3).
- **VS Code** is optional; the repository recommends the Biome extension (`.vscode/extensions.json`), which formats on save.

## 2. Install the workspace

```bash
git clone https://github.com/jbwittner/shepod.git
cd shepod
pnpm install
pnpm check
```

`pnpm check` runs the lint, the module boundaries, the duplicate versions check, the typecheck, the tests and the build. If it passes, your machine is ready.

## 3. Run Shepod from sources, without Docker

The core and the agent run directly with Node, from this clone: no image to build, no container. Only Postgres is needed beside them, and even it is optional.

### Secrets

Create them once: a token shared by the core and an agent named `demo`, and a password and connection URL for Postgres. The `.dev/` folder is ignored by git.

```bash
mkdir -p .dev/core/core_tokens .dev/agent
openssl rand -hex 32 | tee .dev/core/core_tokens/demo > .dev/agent/core_token
openssl rand -hex 32 > .dev/postgres_password
echo "postgres://shepod:$(cat .dev/postgres_password)@127.0.0.1:5432/shepod" > .dev/core/database_url
```

The core reads `.dev/core/` (`database_url`, `core_tokens/<agent>`), the agent reads `.dev/agent/` (`core_token`). Both get the folder from `SHEPOD_SECRETS_DIR`.

### Postgres

Pick one:

- **Installed on your machine.** On macOS with Homebrew:

  ```bash
  brew install postgresql@18
  brew services start postgresql@18
  "$(brew --prefix postgresql@18)/bin/psql" postgres -c "CREATE ROLE shepod LOGIN PASSWORD '$(cat .dev/postgres_password)'" -c "CREATE DATABASE shepod OWNER shepod"
  ```

  On Debian or Ubuntu, `sudo apt install postgresql`, then run the same `psql` command as `sudo -u postgres psql -c … -c …`. Either way Postgres listens on `127.0.0.1:5432`, as `database_url` expects.

- **None.** The core starts without Postgres: it logs `"database connection failed"` with an error code every 5 seconds, its `/readyz` answers 503 `database_unavailable`, and everything else works (the front end, `/api/agents`, the agents' WebSocket). Enough to work on the agent or the front end.

- **In a container**, if you have Docker after all: `docker run -d --name shepod-dev-postgres -p 127.0.0.1:5432:5432 -e POSTGRES_USER=shepod -e POSTGRES_DB=shepod -e POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password -v "$PWD/.dev/postgres_password:/run/secrets/postgres_password:ro" -v shepod-dev-postgres:/var/lib/postgresql postgres:18-alpine`, then `docker start shepod-dev-postgres` the next times.

The core logs `"database connected"` once it reaches Postgres.

### Start the core, an agent and the front end

Each in its own terminal, from the repository root:

```bash
SHEPOD_SECRETS_DIR=$PWD/.dev/core pnpm --filter @jbwittner/shepod-core dev
```

```bash
SHEPOD_SECRETS_DIR=$PWD/.dev/agent SHEPOD_AGENT_NAME=demo pnpm --filter @jbwittner/shepod-agent dev
```

```bash
pnpm --filter @jbwittner/shepod-front dev
```

| Module | Ports                                | Reload                                                         |
| ------ | ------------------------------------ | -------------------------------------------------------------- |
| core   | 8080 (API), 8081 (agents' WebSocket) | restarts on each change (`node --watch`)                       |
| agent  | 8082 (status API)                    | restarts on each change (`node --watch`)                       |
| front  | the Vite port shown in its terminal  | hot reload; `/api`, `/livez`, `/readyz` go to the core on 8080 |

Open the front end at the address Vite prints (by default <http://localhost:5173>). No build is needed between modules: each one reads the others' TypeScript sources directly. The core and the agent use NestJS decorators, which Node cannot run on its own: their `dev` script compiles them on the fly with SWC (`scripts/register-swc.ts`).

Check that the agent is connected:

```bash
curl http://localhost:8080/api/agents
```

```bash
curl -H "Authorization: Bearer $(cat .dev/agent/core_token)" http://localhost:8082/status
```

The first lists `demo` as `online`; the second shows `"state":"connected"`.

### Run the built modules, as in production

To run what the images run, without the watch mode and without Vite, build once, then start each server with Node. The core then serves the built front end itself, on <http://localhost:8080>:

```bash
pnpm build
```

```bash
cd packages/core && SHEPOD_SECRETS_DIR=$PWD/../../.dev/core SHEPOD_STATIC_DIR=$PWD/../front/build node dist/main.js
```

```bash
cd packages/agent && SHEPOD_SECRETS_DIR=$PWD/../../.dev/agent SHEPOD_AGENT_NAME=demo node dist/main.js
```

Run `pnpm build` again after a change.

### Ports, and more agents

- The ports must be free: stop a Docker Compose installation of Shepod first (`docker compose down` in `deploy/compose/`), since it publishes the core on 8080. Otherwise move the servers with `SHEPOD_HTTP_PORT` and `SHEPOD_AGENT_PORT` (core) and `SHEPOD_HTTP_PORT` and `SHEPOD_CORE_URL` (agent); the front end's dev server always sends the API to 8080.
- A second agent needs its own name, token and port: write the same new token to `.dev/core/core_tokens/<name>` and to another folder's `core_token`, then start the agent with that folder, `SHEPOD_AGENT_NAME=<name>` and `SHEPOD_HTTP_PORT=8083`. The core picks up the new token file without a restart.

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
2. **Test first.** Write the failing test, see it fail for the expected reason, then write the code. Tests live in each module's `test/` folder, one `<method>.test.ts` per tested method (see [AGENTS.md](../AGENTS.md)).
3. **Check.** `pnpm format`, then `pnpm check`.
4. **Commit** with a [Conventional Commits](https://www.conventionalcommits.org/) message, in English: `feat: …`, `fix: …`, `docs: …`, `ci: …`, `chore: …`.
5. **Open a pull request to `main`.**

## 6. What the CI does

The workflow is in `.github/workflows/ci.yml`:

- `verify` runs `pnpm check` and gitleaks on every pull request and every push to `main`.
- `publish` runs after it. On a pull request it is a dry run: it builds the images and packs the npm packages. On `main`, it pushes the images and publishes the npm packages (see [Installation](installation.md#published-images-and-packages)).
- A new push cancels the `verify` in progress; a `publish` in progress on `main` always finishes.

Next: the [architecture](architecture.md) of the modules, and the [tips](tips.md).
