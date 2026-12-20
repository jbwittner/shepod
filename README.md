# Shepod

A self-hosted harness for coding agents: fixed Claude and Codex agents, each in its own environment with its own secrets, driven from a single web screen. Deployed on Kubernetes or with Docker Compose; an agent can also run in your own image or on a VM. In V1, one installation serves one person.

_Shepod_: from _shepherd_ and _pod_, the shepherd of pods.

![V1 architecture](docs/images/v1-architecture.png)

## Modules

A pnpm monorepo, organized like the modules of a Maven project: each module has its own `package.json`, dependencies, build and tests, and could move to its own repository.

| Module                    | Package                            | Role                                                                                          | Depends on                    |
| ------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------- |
| `packages/agent-protocol` | `@jbwittner/shepod-agent-protocol` | Core ↔ agent contract: WebSocket messages, agent status HTTP API (OpenAPI), contract version  | —                             |
| `packages/front-api`      | `@jbwittner/shepod-front-api`      | Core ↔ front end contract: JSON API and SSE events (OpenAPI)                                  | —                             |
| `packages/core`           | `@jbwittner/shepod-core`           | API, SSE streams, agents' WebSocket, Postgres; serves the front end; reads the agents' status | `agent-protocol`, `front-api` |
| `packages/agent`          | `@jbwittner/shepod-agent`          | Runs conversations with the Claude and Codex SDKs; exposes its status over HTTP               | `agent-protocol`              |
| `packages/front`          | `@jbwittner/shepod-front`          | Static SvelteKit application                                                                  | `front-api`                   |
| `spikes/*`                |                                    | Throwaway prototypes that nothing imports                                                     | —                             |

```
agent ──▶ agent-protocol ◀── core ──▶ front-api ◀── front
```

**Rules that keep the modules separable:**

- A module uses another one **only through its package name** (`import … from "@jbwittner/shepod-agent-protocol"`), declared as `workspace:*` in its `package.json`. Deep imports (`@jbwittner/shepod-agent-protocol/src/…`) and relative imports into another module are rejected by the TypeScript build (`rootDir`), which `pnpm check` runs.
- The front end never sees `agent-protocol`, the agent never sees `front-api`. The core translates agent events into front-end events. `scripts/check-modules.ts` rejects any other dependency between modules.
- Each package exposes its sources under the `source` condition (development and tests, no build needed) and its build in `dist/` (production, publishing).

**Library versions:** all in the catalog of `pnpm-workspace.yaml`, like Maven's `dependencyManagement`. Modules write `"zod": "catalog:"`; a hard-coded version is rejected (`catalogMode: strict`). Exceptions are named, commented catalogs (`catalog:front` for TypeScript 6).

## Lint and formatting

A single tool, **Biome**, is both the linter (instead of ESLint) and the formatter (Prettier-compatible), for the whole repository: TypeScript, JSON, Svelte, HTML, CSS and Markdown.

- The rules are written **once**, in the root `biome.json`: style (2 spaces, double quotes, 120 columns), recommended rules, and a few stricter ones (no `any`, `import type` required, `.ts` extension in relative imports, no non-null `!`, unused imports and variables rejected).
- Each module has a one-line `biome.json`, `"extends": "//"`, that inherits from the root, like a child `pom.xml` inherits from its parent. A module can add its own exceptions there.
- Current exceptions, in the root `overrides`: `any` allowed in `spikes/`, no import extension required in the front end (resolved by Vite).
- `.vscode/` configures the editor: Biome formats on save, Prettier and ESLint are disabled.

## Commands

Requirements: Node 24 or later, and pnpm (version pinned by `packageManager`): `corepack enable pnpm`.

```bash
pnpm install     # install the whole workspace
pnpm format      # fix formatting and import order
pnpm check       # lint, module boundaries, duplicate versions, typecheck, tests, build
```

## Run it

### With Docker Compose

The core, the built front end and one agent named `demo`, built from this repository's sources (`compose.override.yaml`):

```bash
cd deploy/compose
./init-secrets.sh demo     # creates the demo agent's core token in secrets/ (ignored by git)
docker compose up -d --build
```

The front end is on <http://127.0.0.1:8080>. Both containers turn `healthy` once their `/readyz` answers.

To add an agent, run `./init-secrets.sh <name>`, then copy the `agent-demo` service, its volume and its secret in `compose.yaml`, and mount the new token in the core under `/run/secrets/core_tokens/<name>`.

### From sources, without Docker

```bash
# A core token shared by the core and an agent named "demo" (.dev/ is ignored by git).
mkdir -p .dev/core/core_tokens .dev/agent
openssl rand -hex 32 | tee .dev/core/core_tokens/demo > .dev/agent/core_token

SHEPOD_SECRETS_DIR=$PWD/.dev/core pnpm --filter @jbwittner/shepod-core dev                           # ports 8080 and 8081
SHEPOD_SECRETS_DIR=$PWD/.dev/agent SHEPOD_AGENT_NAME=demo pnpm --filter @jbwittner/shepod-agent dev  # port 8082
pnpm --filter @jbwittner/shepod-front dev                                                            # hot reload, API proxied to the core
```

### Configuration

Environment variables carry names, paths and ports only; secrets are always files.

| Variable             | Module | Default                          | Meaning                                                            |
| -------------------- | ------ | -------------------------------- | ------------------------------------------------------------------ |
| `SHEPOD_SECRETS_DIR` | both   | `/run/secrets`                   | secrets folder: `core_tokens/<agent>` (core), `core_token` (agent) |
| `SHEPOD_HTTP_PORT`   | both   | `8080` / `8082`                  | front end and API (core), status API (agent)                       |
| `SHEPOD_AGENT_PORT`  | core   | `8081`                           | agents' WebSocket                                                  |
| `SHEPOD_STATIC_DIR`  | core   | none (`/app/front` in the image) | built front end; without it the core serves the API only           |
| `SHEPOD_AGENT_NAME`  | agent  | required                         | the agent's name, the same as its token file in the core           |
| `SHEPOD_CORE_URL`    | agent  | `ws://localhost:8081`            | the core's WebSocket                                               |

### Endpoints

- Core, port 8080: `GET /livez`, `GET /readyz`, `GET /api/agents`, and the front end.
- Core, port 8081: the agents' WebSocket, authenticated by `Authorization: Bearer <core token>`, then a `hello`.
- Agent, port 8082: `GET /livez`, `GET /readyz`, and `GET /status` with the agent's core token.

## Documents

- [V1 design](docs/specs/2026-12-18-v1-scope-design.md): intent, stack, design and milestone order.
- [Release workflow, deferred design](docs/specs/2026-12-20-release-workflow-design.md): how versions will be released when needed.
- [Milestone 1 plan: `codex app-server` prototype](docs/plans/2026-12-18-shepod-milestone1-codex-app-server-prototype.md).
