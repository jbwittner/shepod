# Migrating the core and the agent to NestJS

December 21, 2026 · design · decided in the conversation with the project owner. It amends the [V1 design](2026-12-18-v1-scope-design.md): where they disagree, this document wins.

## Intent

Replace Hono with **NestJS** in the two server modules, `core` and `agent`, and Drizzle with **TypeORM** for Postgres.

The owner comes from Spring Boot and wants its conventions: dependency injection, modules, and ready-made integrations (configuration, health checks, database), so that the plumbing is configured rather than hand-written. The trigger was the Postgres readiness check of PR #11: about sixty lines of hand-written code where Spring's actuator needs none.

## Goals

1. `core` and `agent` are NestJS 12 applications, on the Express platform.
2. The core reaches Postgres through **TypeORM** (`@nestjs/typeorm`, driver `pg`), configured from the `database_url` secret, read once at startup, as Spring does.
3. The core's `/readyz` checks the database with **`@nestjs/terminus`** (the TypeORM ping check), instead of hand-written code.
4. Every behavior seen from outside stays the same: ports, paths, response bodies, status codes, close codes, headers, JSON logs, graceful shutdown, Docker images, Compose file, npm package of the agent.
5. The code stays testable without a network, except the Postgres integration tests, which start a real Postgres with Docker. The coding rules of `AGENTS.md` still apply, adjusted only where decorators require it.

## Non-goals

- No tables, entities or migrations yet: the core only connects. TypeORM migrations will replace the Drizzle migrations the V1 design planned, in a later change.
- No change to the contracts (`agent-protocol`, `front-api`): same zod schemas, still browser-safe and free of decorators.
- No change to the front end.
- No OpenAPI generation in this change. It stays planned from the zod schemas (zod-openapi); `@nestjs/swagger` is not used.
- No rewrite of the WebSocket protocol logic.

## Anti-goals

These would make the migration a failure even if it runs:

- A core that crash-loops while Postgres is down. `/livez` must keep answering 200, as the V1 design requires.
- `/livez` of the core or of the agent depending on Postgres, on the WebSocket or on the core.
- A secret in an environment variable, in a log line or in an error message (the database URL holds the password).
- A response body that no longer parses with the contract's schema.
- Nest's default text logs instead of one JSON object per line.

## Constraints

- **Decorators are not erasable syntax.** Node cannot run them from `.ts` sources, so `core` and `agent` need a compile step, in development too. `erasableSyntaxOnly` is turned off for these two modules only, with `experimentalDecorators` and `emitDecoratorMetadata` on. The contracts and the front end keep the base settings. TypeScript 7.1 (the catalog's version) was checked: it compiles decorators and emits `design:paramtypes`.
- **Contracts still run from source.** At runtime in development, `node --conditions=source` resolves the contracts to their `.ts` files, which Node strips itself; only the core's and the agent's own code needs compiling.
- **Vitest needs SWC** (`unplugin-swc`) to emit decorator metadata: Vite's default transform does not.
- **Lint.** Biome must accept parameter decorators (`javascript.parser.unsafeParameterDecoratorsEnabled`). `useImportType` must not turn an injected class into a type-only import, or dependency injection breaks at runtime: check it, and configure or override the rule for these two modules if needed.
- **The agent is also an npm package** installed on VMs: `shepod-agent` stays its binary, `reflect-metadata` becomes a runtime dependency, and the package must still run with a plain `npm install`.
- **Library versions** go through the catalog of `pnpm-workspace.yaml`, as today.

## Approaches considered

| Approach                    | Trade-offs                                                                                                                                  | Decision   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Keep Hono, Spring-like pool | Least change: a pool created at startup, `/readyz` queries it. No DI, no modules, no ready-made integrations                                | Not chosen |
| NestJS + TypeORM            | Closest to Spring Data JPA: entities and repositories, `@nestjs/typeorm`, Terminus' TypeORM ping check. Needs a compile step in development | **Chosen** |
| NestJS + Prisma             | Strongly typed generated client, Terminus check available. Adds a schema file and a code-generation step                                    | Not chosen |
| NestJS + Drizzle            | Keeps the V1 choice, but Terminus has no Drizzle check: the readiness check stays hand-written, which defeats the point                     | Not chosen |
| Agent stays on Hono         | Three read-only routes do not need Nest. But two frameworks in one repository, and the owner wants one                                      | Not chosen |

## Design

### Shared by both modules

- **Bootstrap:** `main.ts` creates the Nest application, turns on the shutdown hooks and listens. It stays wiring only.
- **Configuration:** the environment variables keep their names (`SHEPOD_*`) and defaults. They are read by the existing `readConfig`, and the result is passed to the root module as a value (`CoreModule.register(options)`). _Changed during the build: `@nestjs/config` was left out, since passing values lets the tests build the module with their own configuration, and `readConfig` already validates it._
- **Secrets:** still files under `SHEPOD_SECRETS_DIR`, reread on each use, **except `database_url`**, read once at startup (see below).
- **Logs:** one JSON object per line on stdout, Nest's own messages included. The fields of today's log lines are kept.
- **Graceful shutdown on SIGTERM and SIGINT:** `/readyz` answers 503 as soon as shutdown starts, connections are closed, and the process is forced to exit after 10 seconds, as today. _Built with the existing signal handler of `main.ts`, which calls `app.close()` and keeps the forced exit, rather than Nest's `enableShutdownHooks()`._
- **Validation:** no route takes a body, a query or parameters yet, so no validation pipe is added. When one does, it validates with the contract's zod schema. `nestjs-zod` is left out for now: its latest version (5.6.0) declares support for Nest 10 and 11 only. _Builder's call, accepted._
- **Code style:** the coding rules of `AGENTS.md` stay, parameter properties included: providers, controllers and guards keep explicit `#private` fields assigned in the constructor. _My call: one way to write classes in the whole repository._

### Core

- **Port 8080, HTTP:**
  - `GET /livez`, `GET /readyz`, `GET /api/agents`: same answers as today, typed with the `front-api` schemas.
  - Any other `/api/*` route: 404 in JSON, never `index.html`.
  - The built front end, when `SHEPOD_STATIC_DIR` is set (`@nestjs/serve-static`): existing files, otherwise `index.html` for the client-side router.
- **`/readyz`:**
  - 503 `shutting_down` once shutdown started, without querying Postgres;
  - otherwise Terminus' TypeORM ping check, limited to 2 seconds: 200 `ready`, or 503 `database_unavailable`;
  - the body follows `ReadySchema`, not Terminus' default format.
- **Postgres:**
  - `TypeOrmModule` with the `postgres` driver (`pg`), `synchronize: false`, no entities;
  - the URL is read from `<secrets>/database_url` once at startup. A missing or empty file, a URL that does not parse, or a scheme other than `postgres` or `postgresql` stops the core at startup with a clear message, since it is a configuration error, not an outage. Every other failure (Postgres down, wrong password, unknown database) is retried in the background with `/readyz` at 503, and logged without the URL. _My call: only what can be checked without Postgres stops the core._
  - an unreachable Postgres must **not** stop the core: the application starts, `/livez` answers 200, `/readyz` answers 503, and the connection is retried in the background until it succeeds. TypeORM's default (a few retries, then a startup failure) does not meet this, so the initialization is taken out of the startup path;
  - the URL never appears in a log or an error message.
- **Port 8081, agents' WebSocket:** the current server (`agent-socket.ts`, built on `ws`) and the `AgentRegistry` become Nest providers: started when the module starts, closed on shutdown. Their protocol logic (token check, hello, close codes, single instance) does not change.
- The hand-written `database.ts` and the `postgres` driver are removed.

### Agent

- **Port 8082, HTTP:** `GET /livez`, `GET /readyz` and `GET /status`, same answers as today. `/status` checks the core token in constant time, through a guard.
- **Readiness:** the same list of missing requirements (the core token, a writable home), checked on each call.
- **The connection to the core** (`CoreConnection`, client side of the WebSocket) becomes a provider, opened at startup and closed on shutdown, with its reconnection logic unchanged.
- **The npm package:** `bin` still `shepod-agent`, still reads its version from its `package.json`.

### Tooling

- **Build:** `tsc -p tsconfig.build.json`, as today, with decorators and metadata turned on for these two modules.
- **Development:** one `pnpm --filter <module> dev` command per module, which recompiles and restarts on change, and resolves the contracts from source.
- **Tests:** Vitest with `unplugin-swc`, and Nest's `Test.createTestingModule`, with real servers on port 0 where today's tests use them. The rule "one test file per tested method, a route counts as a method" stays.
- **Postgres in the tests: Testcontainers** (`@testcontainers/postgresql`, the same `postgres:18-alpine` image as Compose). The core's tests prove against a real Postgres that `/readyz` answers 200 `ready`, and that a core started while Postgres is down turns ready once it comes up. _Owner's decision._ Consequences:
  - `pnpm check` needs Docker on the machine; the CI's `verify` job already has it on its Ubuntu runner;
  - the container is started by each test that needs it (four tests, a few seconds each), so that every test starts from a clean Postgres. _Changed during the build: one container per file would save little at this size._
  - the other tests (failures, fakes, everything else) still need neither Docker nor a network.
- **Docker:** same two targets and same image contract. The core image still serves the front end from `/app/front`.

### Documents to update

- The V1 design: the stack table (NestJS for the core and the agent, TypeORM instead of Drizzle), a row for Hono and for Drizzle in "Rejected", the health section (`/readyz` through Terminus) and the Postgres section (URL read at startup).
- `AGENTS.md`: Docker as a requirement of `pnpm check`, the module table, the `erasableSyntaxOnly` exception, the `createApp(deps)` convention (replaced by Nest testing modules), the secrets rule and its `database_url` exception, decorators in the coding rules.
- The guides in `docs/`: development (commands), architecture, configuration.

### Relation to PR #11

This work starts from the branch of PR #11 (Postgres in Compose, `init-secrets.sh`, the `database_unavailable` status and its documentation), which it keeps. It replaces only the Hono-specific code. PR #11 is then closed without merging, or merged first: both work.

## Left to the builder

- The module layout inside each package (one module per concern, or fewer), and file names, within the rule "one test file per tested method".
- How the background connection retry is built (TypeORM's `manualInitialization`, a retry loop, a provider that initializes the `DataSource`), as long as the behavior above holds.
- How Nest's logger is made to write JSON lines (Nest's `ConsoleLogger` with `json: true`, or a logger built on today's `log.ts`).
- The development runner (Nest CLI with SWC, or `tsc --watch` with `node --watch`).
- How HTTP routes are tested (requests against an application listening on port 0, or another approach that needs no network).
- The order of the migration (core first, then agent, or the reverse), as long as `pnpm check` passes at each commit.
