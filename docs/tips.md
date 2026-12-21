# Tips

## pnpm

- **`pnpm: command not found`**: run `corepack enable pnpm`. If Node comes from a read-only location (Nix, for example), corepack cannot write next to it: give it a folder on your `PATH`, `corepack enable pnpm --install-directory ~/.local/bin`, or install pnpm with your package manager.
- **Wrong pnpm version**: `pnpm --version`, run from the repository, must print the version of `packageManager` in `package.json`. A pnpm installed by another package manager can be older: recent pnpm versions switch to the pinned version by themselves, otherwise use corepack.
- **Add a library**: add its version to the catalog in `pnpm-workspace.yaml`, then write `"<name>": "catalog:"` in the module's `package.json` and run `pnpm install`.

## Tests

- **Run one test file, or one test**: `pnpm --filter <package> exec vitest run <file> -t "<test name>"`.
- **Watch mode**: `pnpm --filter <package> exec vitest` reruns the tests on each change.
- **Where a test goes**: `src/agents/registry.ts` → `test/agents/registry/<method>.test.ts`; an HTTP route counts as a method (`test/app/get-livez.test.ts`). Shared test code goes in the module's `test/helpers.ts`.

- **`pnpm check` fails on the Postgres tests**: they start a real Postgres with Docker (Testcontainers). Start Docker and run the check again.

## Lint and formatting

- **`pnpm lint` fails on a Markdown table or a compose file**: Prettier formats Markdown and YAML too. Run `pnpm format`.
- **Nest cannot resolve a dependency (`Nest can't resolve dependencies of …`)**: the injected class is imported with `import type`, which erases it at runtime. Import it as a value; `consistent-type-imports` is off in `core` and `agent` for that reason.
- **ESLint asks for a type you find obvious**: types are explicit on every return type (`explicit-function-return-type`), and `any` is forbidden; use `unknown` and check the value with a zod schema.
- **ESLint reports a floating promise**: await it, or mark it `void` with a comment when nothing is left to wait for (the promise catches its own failures).

## Running locally

- **Check that an agent is connected**: `curl http://localhost:8080/api/agents` lists the agents and their state.
- **Read an agent's status**, with its token in `SHEPOD_CORE_TOKEN` (from `packages/agent/dev.env` with `pnpm dev`):

  ```bash
  curl -H "Authorization: Bearer $SHEPOD_CORE_TOKEN" http://localhost:8082/status
  ```

  It reports the last reason the core refused the agent, if any.

- **An agent is refused**: its `SHEPOD_CORE_TOKEN` must be the token of its own entry in the core's `SHEPOD_CORE_TOKENS`, and its `SHEPOD_AGENT_NAME` the name of that entry. Only one instance of an agent may be connected at a time.
- **A new token or a new agent is not taken into account**: secrets are read once at startup. Restart the core, and the agent whose token changed (`docker compose up -d` recreates the containers whose variables changed).
- **The core stops at once with `core cannot start`**: `SHEPOD_DATABASE_URL` is missing or not a `postgres://` URL, or an entry of `SHEPOD_CORE_TOKENS` is malformed. The log line names the variable, and the entry by its position.
- **`/readyz` answers `database_unavailable`**: Postgres is stopped or unreachable, or `SHEPOD_DATABASE_URL` holds a wrong password or database name (the core logs `"database connection failed"` with the error code, `28P01` for a wrong password). From sources, run `pnpm dev:db`. With Compose, check `docker compose ps postgres`.
- **The core cannot log in to Postgres after the secrets were regenerated**: Postgres reads its password only when its volume is created. Restore the previous `POSTGRES_PASSWORD` in `.env`, or delete the volume to start an empty database: `docker compose down -v`, or `docker compose --file compose.dev.yaml down -v` from sources.
- **The front end shows no data**: the core must be running on port 8080, since the Vite server proxies `/api` to it.

## Docker Compose

- **Follow the logs**: `docker compose logs -f core agent-demo`. Each line is one JSON object.
- **Rebuild after a change in the sources**: `docker compose up -d --build`.
- **Start over**: `docker compose down -v` also deletes the database and the agents' disks (worktrees and sessions).
- **Open a SQL shell**: `docker compose exec postgres psql --username=shepod shepod`.
- **Build one image only**: `docker build --target core -t ghcr.io/jbwittner/shepod-core:dev .` (or `--target agent`), from the repository's root.

## Secrets

- Never commit a token, an `auth.json`, a `.env` or a `dev.env` file; git ignores them (only `dev.env.example` is committed). Before a commit, `git status --short` must list none. The `.dev/` and `deploy/compose/secrets/` folders of older versions held secret files: they are no longer read, and can be deleted.
- The CI runs gitleaks on every pull request.
