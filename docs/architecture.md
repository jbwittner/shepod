# Architecture

The design and its reasons are in the [V1 design](specs/2026-12-18-v1-scope-design.md). This page describes how the code is organized.

## Modules

A pnpm monorepo, organized like the modules of a Maven project: each module has its own `package.json`, dependencies, build and tests, and could move to its own repository.

| Module                    | Package                            | Role                                                                                           | Depends on                    |
| ------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------- |
| `packages/agent-protocol` | `@jbwittner/shepod-agent-protocol` | Core ↔ agent contract: WebSocket messages, agent status HTTP API, contract version             | —                             |
| `packages/front-api`      | `@jbwittner/shepod-front-api`      | Core ↔ front end contract: JSON API and SSE events; browser-safe                               | —                             |
| `packages/core`           | `@jbwittner/shepod-core`           | NestJS server: API, agents' WebSocket, Postgres (TypeORM); serves the built front end          | `agent-protocol`, `front-api` |
| `packages/agent`          | `@jbwittner/shepod-agent`          | NestJS worker: runs conversations with the Claude and Codex SDKs; exposes its status over HTTP | `agent-protocol`              |
| `packages/front`          | `@jbwittner/shepod-front`          | Static SvelteKit application (Svelte 5 runes, Tailwind 4)                                      | `front-api`                   |

```
agent ──▶ agent-protocol ◀── core ──▶ front-api ◀── front
```

## Rules that keep the modules separable

- A module uses another one **only through its package name** (`import … from "@jbwittner/shepod-agent-protocol"`), declared as `workspace:*` in its `package.json`. Deep imports and relative imports into another module are rejected by the TypeScript build (`rootDir`), which `pnpm check` runs.
- The front end never sees `agent-protocol`, the agent never sees `front-api`. The core translates agent events into front-end events. `scripts/check-modules.ts` holds the allowed dependencies and rejects any other; a new module must be declared there.
- Each package exposes its sources under the `source` condition (development and tests, no build needed) and its build in `dist/` (production, publishing).
- Values shared by both sides of a contract (paths, header names, close codes, enum values) are exported by the contract and never retyped.
- Contracts are zod schemas: each schema is the single source of truth, bounded and strict, and the types are inferred from it.

## NestJS in the core and the agent

- Each server module has one root module built by a static method from values: `CoreModule.register(options)`, `AgentModule.register(options)`. `main.ts` reads the configuration and passes it; tests pass their own and start the real application on port 0.
- The protocol code is plain TypeScript wrapped in providers: the agents' WebSocket server (`AgentSocketService`), the agent's connection to the core (`CoreConnectionService`).
- Postgres is a TypeORM data source with `manualInitialization`: `DatabaseConnector` connects it in the background and retries every 5 seconds, so that the core starts while Postgres is down. `/readyz` uses Terminus' TypeORM ping check.
- Nest's own logs go through `JsonLogger`, as one JSON object per line like the rest.
- **Decorators need a compile step.** Node strips types but cannot run decorators, so `core` and `agent` turn `erasableSyntaxOnly` off and decorator metadata on. SWC compiles them on the fly: in Vitest through `unplugin-swc`, in development through `scripts/register-swc.ts`, a Node loader hook. The build uses `tsc`, which emits the metadata too. The contracts stay erasable and run from their sources.

## Library versions

All versions are in the catalog of `pnpm-workspace.yaml`, like Maven's `dependencyManagement`. Modules write `"zod": "catalog:"`; a hard-coded version is rejected (`catalogMode: strict`). Exceptions are named, commented catalogs, such as `catalog:front` for TypeScript 6, which svelte-check needs.

## Lint and formatting

A single tool, **Biome**, is both the linter (instead of ESLint) and the formatter (Prettier-compatible), for the whole repository: TypeScript, JSON, Svelte, HTML, CSS, Markdown and YAML.

- The rules are written **once**, in the root `biome.json`: style (2 spaces, double quotes, 120 columns), recommended rules, and stricter ones (no `any`, explicit types, `import type` required, `.ts` extension in relative imports, no non-null `!`, unused imports and variables rejected).
- Each module has a one-line `biome.json`, `"extends": "//"`, that inherits from the root, like a child `pom.xml` inherits from its parent. A module can add its own exceptions there.
- `.vscode/` configures the editor: Biome formats on save, Prettier and ESLint are disabled.

## Deployment

- One `Dockerfile` with two targets, `core` and `agent`, which share a build stage running `pnpm deploy`.
- The core image holds no SDK and no git; it serves the built front end from `/app/front`.
- The agent image is a contract that users extend with `FROM` (see [Installation](installation.md#extend-the-agent-image)). The agent can also be installed with npm in another image or on a VM.
