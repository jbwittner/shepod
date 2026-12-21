# NestJS migration implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the core and the agent on NestJS 12, and connect the core to Postgres through TypeORM with a Terminus readiness check, without changing any behavior seen from outside.

**Architecture:** Each server module gets one dynamic root module (`CoreModule.register(options)`, `AgentModule.register(options)`) that receives its configuration as a value, so tests build it with their own values. The protocol code that exists today (`agent-socket.ts`, `registry.ts`, `connection.ts`) is wrapped in providers, not rewritten. Postgres is a TypeORM `DataSource` with `manualInitialization`, connected in the background by a provider that retries until it succeeds.

**Tech Stack:** NestJS 12 (`@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`, `@nestjs/terminus`, `@nestjs/typeorm`, `@nestjs/serve-static`, `@nestjs/testing`), TypeORM 1.x with `pg`, `reflect-metadata`, `rxjs`, Vitest with `unplugin-swc` and `@swc/core`, `@swc-node/register` for development, `@testcontainers/postgresql`.

**Spec:** [docs/specs/2026-12-21-nestjs-migration-design.md](../specs/2026-12-21-nestjs-migration-design.md)

## Global Constraints

- Every behavior seen from outside stays the same: ports 8080, 8081, 8082; paths; response bodies parsed by the contract schemas; status codes; WebSocket close codes; JSON log lines with `time`, `level`, `msg`.
- `/livez` never depends on Postgres, on the WebSocket or on the core.
- The core never logs the database URL, nor an error message that could quote it.
- Readiness check timeout: 2 seconds (`DATABASE_CHECK_TIMEOUT_MS = 2000`), below the 3 s healthcheck timeout.
- `database_url` is read once at startup; a missing or empty file, an unparseable URL, or a scheme other than `postgres:` or `postgresql:` stops the core at startup.
- Coding rules of `AGENTS.md` apply, parameter properties still forbidden: explicit `#private` fields assigned in the constructor.
- Library versions only in the catalog of `pnpm-workspace.yaml`.
- `pnpm check` passes at every commit; Docker is required for the Postgres integration tests.

## Review Focus

1. **Postgres down at startup:** the core starts, `/livez` 200, `/readyz` 503 `database_unavailable`, and turns ready once Postgres comes up. Test in Task 3.
2. **Wrong password:** retried, not a startup failure, and the log line holds no URL. Test in Task 3 (`DatabaseConnector` logs only the error code).
3. **SIGTERM while Postgres is down:** the background retry stops, so the process exits within the 10 s limit. Test in Task 3 (`DatabaseConnector` stops retrying on shutdown).
4. **Unknown `/api/*` route with a front end served:** 404 JSON, never `index.html`. Test kept in Task 2.
5. **Express defaults leaking:** no `X-Powered-By` header. Test in Task 2.

---

### Task 1: Tooling for decorators in the core

**Files:**

- Modify: `pnpm-workspace.yaml`, `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/vitest.config.ts`, `biome.json`

- [ ] **Step 1:** Add to the catalog and to the core's dependencies the Nest, TypeORM, `pg`, `reflect-metadata`, `rxjs` packages of the Tech Stack; dev dependencies `unplugin-swc`, `@swc/core`, `@swc-node/register`, `@testcontainers/postgresql`. Run `pnpm install`.
- [ ] **Step 2:** In `packages/core/tsconfig.json`, set `erasableSyntaxOnly: false`, `experimentalDecorators: true`, `emitDecoratorMetadata: true`.
- [ ] **Step 3:** In `packages/core/vitest.config.ts`, add the `unplugin-swc` Vite plugin so that tests get decorator metadata; keep the `source` conditions.
- [ ] **Step 4:** In `biome.json`, enable `javascript.parser.unsafeParameterDecoratorsEnabled`. If `useImportType` turns injected classes into type imports, turn it off for `packages/core/src/**` and `packages/agent/src/**` with a comment saying why.
- [ ] **Step 5:** Change the core's `dev` script to `node --import @swc-node/register/esm-register --conditions=source --watch src/main.ts`.
- [ ] **Step 6:** Run `pnpm check`. Expected: every existing test passes, unchanged.
- [ ] **Step 7:** Commit: `build: compile the core with decorators and their metadata`.

### Task 2: The core's HTTP application on Nest

**Files:**

- Create: `packages/core/src/core.module.ts`, `src/health.controller.ts`, `src/agents.controller.ts`, `src/api-not-found.controller.ts`, `src/shutdown-state.ts`, `src/json-logger.ts`
- Delete: `packages/core/src/app.ts`
- Modify: `packages/core/test/helpers.ts`, every file of `packages/core/test/app/`
- Test: `test/app/get-livez.test.ts`, `get-readyz.test.ts`, `get-api-agents.test.ts`, `any-api-unknown.test.ts`, `get-front-end.test.ts`, `test/json-logger/log.test.ts`, `test/shutdown-state/beforeApplicationShutdown.test.ts`

**Interfaces:**

- Produces:
  - `CoreModule.register(options: CoreModuleOptions): DynamicModule`, with `CoreModuleOptions = { config: CoreConfig; registry: Pick<AgentRegistry, "list">; databaseHealth?: DatabaseHealth }`. Without `databaseHealth`, Task 3's real one is used.
  - `DatabaseHealth` (abstract class, injection token): `isReady(): Promise<boolean>`.
  - `ShutdownState`: `isShuttingDown: boolean`, set by `beforeApplicationShutdown()`.
  - `JsonLogger implements LoggerService`: writes through `log()` of `log.ts`.
  - Test helper `startCore(overrides?: Partial<CoreModuleOptions>): Promise<RunningCore>`, `RunningCore = { url: string; close(): Promise<void> }`: builds the module, disables `X-Powered-By`, listens on port 0 on `127.0.0.1`.

- [ ] **Step 1: Rewrite the app tests on `startCore`.** Same cases and expected values as today, through `fetch(`${core.url}/readyz`)`. New cases:
  - `GET /readyz` "answers 503 database_unavailable when the database is not ready" with `databaseHealth: { isReady: () => Promise.resolve(false) }`;
  - `GET /livez` "sends no X-Powered-By header": `expect(response.headers.get("x-powered-by")).toBeNull()`;
  - `ShutdownState.beforeApplicationShutdown` "marks the core as shutting down";
  - `JsonLogger.log` "writes one JSON line with level info and the message".
- [ ] **Step 2:** Run `pnpm --filter @jbwittner/shepod-core test`. Expected: FAIL, `CoreModule` has no `register` (create the module file empty first, so that the failure is the missing behavior, not the import).
- [ ] **Step 3:** Implement the controllers and the module. `/readyz`: `shutting_down` first, without calling the database; otherwise `databaseHealth.isReady()`. `api/*` catch-all answers `{ error: "not found" }` with 404. `ServeStaticModule.forRoot({ rootPath: staticDir, exclude: ["/api/{*path}"] })` only when `staticDir` is set, registered after the API controllers.
- [ ] **Step 4:** Run the core's tests. Expected: PASS.
- [ ] **Step 5:** Commit: `refactor: serve the core's HTTP API with NestJS`.

### Task 3: Postgres through TypeORM, Terminus and a background connection

**Files:**

- Create: `packages/core/src/database.module.ts`, `src/database-connector.ts`, `src/terminus-database-health.ts`
- Modify: `packages/core/src/config.ts`, `src/core.module.ts`
- Delete: `packages/core/src/database.ts`, `test/database/`, the `postgres` dependency
- Test: `test/config/readDatabaseUrl.test.ts`, `test/database-connector/onApplicationBootstrap.test.ts`, `test/database-connector/beforeApplicationShutdown.test.ts`, `test/app/get-readyz.test.ts` (real Postgres cases)

**Interfaces:**

- Consumes: `CoreModule.register`, `DatabaseHealth` from Task 2.
- Produces:
  - `readDatabaseUrl(file: string): string` in `config.ts`: throws `Error("database_url: …")` without the URL in the message.
  - `DatabaseModule.register(options: { url: string; retryDelayMs: number }): DynamicModule`: `TypeOrmModule.forRoot({ type: "postgres", url, synchronize: false, manualInitialization: true, entities: [] })`, plus `DatabaseConnector` and `TerminusDatabaseHealth` provided as `DatabaseHealth`.
  - `DatabaseConnector`: `onApplicationBootstrap()` starts `dataSource.initialize()` in the background, retried every `retryDelayMs` (production: `DATABASE_RETRY_DELAY_MS = 5000`), logs `"database connected"` or `"database connection failed"` with `{ code }` only; `beforeApplicationShutdown()` stops the retries and destroys the `DataSource` when initialized.
  - `TerminusDatabaseHealth.isReady()`: `TypeOrmHealthIndicator.pingCheck("database", { timeout: DATABASE_CHECK_TIMEOUT_MS })`, true when up, false when down or throwing.
  - `CoreModuleOptions` gains `databaseUrl: string` and `databaseRetryDelayMs?: number`.
  - Test helper `startPostgres(hostPort?: number): Promise<StartedPostgreSqlContainer>` (image `postgres:18-alpine`).

- [ ] **Step 1: Write the failing tests.**
  - `readDatabaseUrl`: returns the trimmed URL; throws for a missing file, an empty file, `not a url`, and `mysql://u:p@h/db`; the error message never contains `p@h`.
  - `GET /readyz` with a real Postgres: "is ready once Postgres answers" (poll until 200 within 10 s); "turns ready when Postgres starts after the core": start the core on a URL to `closedPort()`, expect 503 `database_unavailable`, start Postgres on that host port, expect 200 within 10 s with `databaseRetryDelayMs: 200`.
  - `DatabaseConnector.onApplicationBootstrap` "logs the error code, never the URL" with a wrong password against the real Postgres: the captured log lines do not contain the password.
  - `DatabaseConnector.beforeApplicationShutdown` "stops retrying": with a closed port, after shutdown no new `initialize()` call happens within 3 × `retryDelayMs`.
- [ ] **Step 2:** Run the core's tests. Expected: FAIL for the missing behavior.
- [ ] **Step 3:** Implement the three files and `readDatabaseUrl`; wire `DatabaseModule` into `CoreModule` when no `databaseHealth` override is given.
- [ ] **Step 4:** Run the core's tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: connect the core to Postgres with TypeORM and check it with Terminus`.

### Task 4: The agents' WebSocket as a provider, and the core's bootstrap

**Files:**

- Create: `packages/core/src/agent-socket.service.ts`
- Modify: `packages/core/src/core.module.ts`, `src/main.ts`
- Test: `test/agent-socket-service/onApplicationBootstrap.test.ts`, `test/agent-socket-service/beforeApplicationShutdown.test.ts`

**Interfaces:**

- Consumes: `createAgentServer(registry)`, `AgentRegistry`, `CoreModule.register`.
- Produces: `AgentSocketService`: listens on `config.agentPort` at bootstrap, closes the agents' connections at `beforeApplicationShutdown`. `CoreModuleOptions.registry` becomes an `AgentRegistry`.

- [ ] **Step 1:** Tests: "accepts a hello on the agent port once the core started" (agent port 0 in the test config, the existing `exchange` helper); "closes the agents' connections with goingAway on shutdown".
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement the service. `main.ts`: `readConfig`, `readDatabaseUrl`, `NestFactory.create(CoreModule.register(…), { logger: new JsonLogger() })`, disable `X-Powered-By`, `enableShutdownHooks()`, listen on `httpPort`, log `"core started"` as today, and keep the forced exit after `SHUTDOWN_TIMEOUT_MS`.
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS. Then a real run: `docker compose up -d --build` in a separate project, `/readyz` 200; Postgres stopped: 503; restarted: 200.
- [ ] **Step 5:** Commit: `refactor: run the core's agent socket and bootstrap on NestJS`.

### Task 5: The agent on Nest

**Files:**

- Create: `packages/agent/src/agent.module.ts`, `src/health.controller.ts`, `src/status.controller.ts`, `src/core-token.guard.ts`, `src/requirements.ts`, `src/core-connection.service.ts`, `src/json-logger.ts`
- Delete: `packages/agent/src/http.ts`
- Modify: `packages/agent/package.json`, `tsconfig.json`, `vitest.config.ts`, `src/main.ts`, `test/helpers.ts`, `test/http/*` (moved to `test/app/`)
- Test: `test/app/get-livez.test.ts`, `get-readyz.test.ts`, `get-status.test.ts`, `test/requirements/listMissingRequirements.test.ts`, `test/core-token-guard/canActivate.test.ts`

**Interfaces:**

- Produces: `AgentModule.register(options: AgentModuleOptions): DynamicModule`, `AgentModuleOptions = { readToken(): string | undefined; missing(): string[]; status(): AgentStatus; connection?: CoreConnection }`, the same three functions `createHttpApp` takes today; `listMissingRequirements(readToken: () => string | undefined, home: string): string[]`; test helper `startAgent(overrides?)` like `startCore`.

- [ ] **Step 1:** Same tooling as Task 1 for the agent (`reflect-metadata` as a runtime dependency of the published package).
- [ ] **Step 2:** Port the three route tests to `startAgent`, same cases and values; add `listMissingRequirements` "lists the missing token and an unwritable home"; `CoreTokenGuard.canActivate` "refuses a wrong token in constant time" (same token, other token, no header).
- [ ] **Step 3:** Run the agent's tests. Expected: FAIL.
- [ ] **Step 4:** Implement; `main.ts` keeps the version, `instanceId`, `startedAt`, the log lines and the forced exit.
- [ ] **Step 5:** Run `pnpm check` and a real Compose run (the agent turns healthy and online in `/api/agents`). Expected: PASS.
- [ ] **Step 6:** Commit: `refactor: run the agent on NestJS`.

### Task 6: Documents and pull request

**Files:**

- Modify: `docs/specs/2026-12-18-v1-scope-design.md`, `AGENTS.md`, `docs/development.md`, `docs/architecture.md`, `docs/configuration.md`, `docs/tips.md`, `README.md` if needed

- [ ] **Step 1:** Update the documents listed in the spec's "Documents to update".
- [ ] **Step 2:** `pnpm format`, `pnpm check`, gitleaks on the branch; `git status --short` lists nothing under `.dev/` or `deploy/compose/secrets/`.
- [ ] **Step 3:** Commit, push, open the pull request.
