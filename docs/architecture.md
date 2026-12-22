# Architecture

The design and its reasons are in the [V1 design](specs/2026-12-18-v1-scope-design.md). This page describes how the code is organized.

## Modules

A pnpm monorepo, organized like the modules of a Maven project: each module has its own `package.json`, dependencies, build and tests, and could move to its own repository.

| Module            | Package                    | Role                                                                                                           | Depends on |
| ----------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------- |
| `packages/common` | `@jbwittner/shepod-common` | What the others share: core ↔ agent and core ↔ front end contracts, JSON logs, HTTP status codes; browser-safe | —          |
| `packages/core`   | `@jbwittner/shepod-core`   | NestJS server: API, agents' WebSocket, Postgres (TypeORM); serves the built front end                          | `common`   |
| `packages/agent`  | `@jbwittner/shepod-agent`  | NestJS worker: runs conversations with the Claude SDK (Codex is planned); exposes its status over HTTP         | `common`   |
| `packages/front`  | `@jbwittner/shepod-front`  | Static SvelteKit application (Svelte 5 runes, Tailwind 4)                                                      | `common`   |

```
agent ──▶ common ◀── core
             ▲
           front
```

## Rules that keep the modules separable

- A module uses another one **only through its package name** (`import … from "@jbwittner/shepod-common"`), declared as `workspace:*` in its `package.json`. Deep imports and relative imports into another module are rejected by the TypeScript build (`rootDir`), which `pnpm check` runs.
- `common` keeps the two contracts in two folders, `src/agent-protocol/` and `src/front-api/`; a fact both need is defined once. The core translates agent events into front-end events. `common` stays browser-safe, since the front end imports it: no `node:` and no Nest. `scripts/check-modules.ts` holds the allowed dependencies and rejects any other; a new module must be declared there.
- Each package exposes its sources under the `source` condition (development and tests, no build needed) and its build in `dist/` (production, publishing).
- Values shared by several modules (paths, header names, close codes, HTTP status codes, enum values) are exported by `common` and never retyped.
- Contracts are zod schemas: each schema is the single source of truth, bounded and strict, and the types are inferred from it.

## How a turn runs

A turn is one message from the user and the agent's answer to it.

1. The front end posts the message. The core refuses it when the agent is offline, not ready or too old, or when its configuration is wrong; otherwise it stores the turn in Postgres. A message sent during a turn waits there, in the core; when no other turn of the conversation runs, the core gives the turn to the agent over the WebSocket (`turn_start`), which names its configuration when a [configuration repository](profiles.md) is set.
2. The agent's `TurnRunner` (`packages/agent/src/turns/`) runs the turn in the folder `~/sessions/<conversation id>`, once the driver of the previous one has ended or was given up. It puts the files of `~/.shepod/profile/` back as the core last sent them, calls an `AgentDriver` and guarantees exactly one final event, whatever the driver does. A turn that waits keeps the settings and `SOUL.md` of the configuration it names, even when a newer one arrives; only the files of the skills and the sub-agents are then the newer ones.
3. `ClaudeDriver` (`packages/agent/src/drivers/`) calls the Claude SDK, which starts Claude Code's own binary in a child process, and translates its messages into the contract's events. The Claude session has the conversation's id.
4. The core's `ConversationsService` (`packages/core/src/conversations/`) numbers and stores each event, and only then sends it to the browsers as server-sent events. A browser that reconnects asks for what follows the last event it received.

When the agent's connection closes, or when the core restarts, the turns in progress and those waiting behind them end as failed: they do not resume.

## How the configuration is read

1. `ConfigurationService` (`packages/core/src/configuration/`) checks the repository at startup, every minute and when the page asks for it. `GitRepository` runs `git` with a time limit: it first asks for the commit of the branch, and downloads only a commit it has not read yet.
2. `readConfiguration` validates that commit as a whole: `shepod.yaml`, then the profile and the skills of each agent. An error stays with its agent; only a wrong `shepod.yaml` stops them all.
3. The result, errors included, replaces the previous version in one step, in Postgres and in memory. A failed check changes nothing.
4. `AgentTurns` sends an agent its configuration when it connects and when a new version is in use. `ConfigurationSender` sends nothing that has not changed, and leaves out the contents that the agent holds. The agent's `ProfileStore` (`packages/agent/src/profile/`) installs them in `~/.shepod/profile/`, where they stay.
5. The configuration of a turn is chosen when it starts, never before: a waiting turn gets the version in use at that moment, and its commit is recorded in the turn's first event.

## NestJS in the core and the agent

- Each server module has one root module built by a static method from values: `CoreModule.register(options)`, `AgentModule.register(options)`. `main.ts` reads the configuration and passes it; tests pass their own and start the real application on port 0.
- The protocol code is plain TypeScript wrapped in providers: the agents' WebSocket server (`AgentSocketService`), the agent's connection to the core (`CoreConnectionService`).
- Postgres is a TypeORM data source with `manualInitialization`: `DatabaseConnector` connects it in the background and retries every 5 seconds, so that the core starts while Postgres is down. Each connection runs the migrations of `src/database/migrations/`, then fails the turns that a previous run left unfinished, and only then opens the conversations' store. Entities and migrations are listed as classes in `database-options.ts`; the schema only changes through a new migration. Every query is bounded in time, by the core and by the server (limits in the same file): a call that Postgres does not answer fails, and its connection is closed. `/readyz` uses Terminus' TypeORM ping check.
- Nest's own logs go through `JsonLogger`, as one JSON object per line like the rest.
- **Decorators need a compile step.** Node strips types but cannot run decorators, so `core` and `agent` turn `erasableSyntaxOnly` off and decorator metadata on. SWC compiles them on the fly: in Vitest through `unplugin-swc`, in development through `scripts/register-swc.ts`, a Node loader hook. The build uses `tsc`, which emits the metadata too. `common` stays erasable and runs from its sources.

## Library versions

All versions are in the catalog of `pnpm-workspace.yaml`, like Maven's `dependencyManagement`. Modules write `"zod": "catalog:"`; a hard-coded version is rejected (`catalogMode: strict`). Exceptions are named, commented catalogs, such as `catalog:front` for TypeScript 6, which svelte-check needs.

## Lint and formatting

**ESLint** lints the TypeScript and Svelte code, and **Prettier** formats the whole repository: TypeScript, JSON, Svelte, HTML, CSS, Markdown and YAML. `pnpm lint` runs `prettier --check`, then `eslint`; `pnpm format` runs `eslint --fix`, then `prettier --write`.

- The lint rules are written **once**, in the root `eslint.config.ts`, for every module: ESLint's recommended rules, typescript-eslint's `strictTypeChecked` rules, which read the types (promises awaited, no unsafe `any`, no needless condition), `eslint-plugin-svelte`, and the coding rules of `AGENTS.md` a linter can check (braces, no nested ternary, no `??=`, explicit return types, typed `let`, `node:` imports, `.ts` extensions, sorted imports). A module's exceptions are blocks of that file, matched by path, such as `consistent-type-imports` off in `core/src` and `agent/src` for Nest.
- The rules that read the types run on TypeScript 6, whose JavaScript API typescript-eslint needs; the modules build with TypeScript 7. `eslint.config.ts` is loaded by Node itself (`--flag unstable_native_nodejs_ts_config`).
- The format is written once too, in `.prettierrc.json`: 2 spaces, double quotes, semicolons, trailing commas, 100 columns, with `prettier-plugin-svelte`. `eslint-config-prettier` turns off the lint rules that would fight it.
- `.vscode/` configures the editor: Prettier formats on save, and ESLint fixes on save.

## Deployment

- One `Dockerfile` with two targets, `core` and `agent`, which share a build stage running `pnpm deploy`.
- The core image holds no SDK, but has `git`, to read the configuration repository; it serves the built front end from `/app/front`.
- The agent image is a contract that users extend with `FROM` (see [Installation](installation.md#extend-the-agent-image)). The agent can also be installed with npm in another image or on a VM.
