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

- **`pnpm lint` fails on a Markdown table or a compose file**: Biome formats Markdown and YAML too. Run `pnpm format`.
- **Nest cannot resolve a dependency (`Nest can't resolve dependencies of …`)**: the injected class is imported with `import type`, which erases it at runtime. Import it as a value; `useImportType` is off in `core` and `agent` for that reason.
- **Biome asks for a type you find obvious**: types are explicit on every parameter and return type (`useExplicitType`), and `any` is forbidden; use `unknown` and check the value with a zod schema.

## Running locally

- **Check that an agent is connected**: `curl http://localhost:8080/api/agents` lists the agents and their state.
- **Read an agent's status**, with its token:

  ```bash
  curl -H "Authorization: Bearer $(cat .dev/agent/core_token)" http://localhost:8082/status
  ```

  It reports the last reason the core refused the agent, if any.
- **An agent is refused**: its token must be the same in the core (`core_tokens/<agent>`) and the agent (`core_token`), and its name must match the token file's name. Only one instance of an agent may be connected at a time.
- **A new token is taken without a restart**: secrets are reread on each use, except `database_url`, read once when the core starts.
- **The core stops at once with `core cannot start`**: `database_url` is missing, empty, or not a `postgres://` URL. The log line names the file to fix.
- **`/readyz` answers `database_unavailable`**: Postgres is stopped or unreachable, or `database_url` holds a wrong password or database name (the core logs `"database connection failed"` with the error code, `28P01` for a wrong password). From sources, check `docker ps` for `shepod-dev-postgres` and the URL in `.dev/core/database_url`. With Compose, check `docker compose ps postgres`, and rerun `./init-secrets.sh` if the secret files are missing.
- **The core cannot log in to Postgres after the secrets were regenerated**: Postgres reads its password only when its volume is created. Restore the previous `postgres_password` and `database_url`, or delete the volume to start an empty database: `docker compose down -v`, or `docker rm -f shepod-dev-postgres && docker volume rm shepod-dev-postgres` from sources.
- **The front end shows no data**: the core must be running on port 8080, since the Vite server proxies `/api` to it.

## Docker Compose

- **Follow the logs**: `docker compose logs -f core agent-demo`. Each line is one JSON object.
- **Rebuild after a change in the sources**: `docker compose up -d --build`.
- **Start over**: `docker compose down -v` also deletes the database and the agents' disks (worktrees and sessions).
- **Open a SQL shell**: `docker compose exec postgres psql --username=shepod shepod`.
- **Build one image only**: `docker build --target core -t shepod/core:dev .` (or `--target agent`), from the repository's root.

## Secrets

- Never commit a token, an `auth.json` or a file from `.dev/` or `deploy/compose/secrets/`; both folders are ignored by git. Before a commit, `git status --short` must list nothing under them.
- The CI runs gitleaks on every pull request.
