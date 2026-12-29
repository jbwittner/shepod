# Shepod V1, in a new repository

December 18, 2026 · design · validated in the conversation. Rewritten after the decision to **start over from a new repository, all in TypeScript**. Completed on December 20, 2026: **code-first OpenAPI documents** for the front end and for the agents, and an **HTTP status API for agents** with their health probes; **public project**, worker installable in three ways, **a single agent per environment**, and a V1 that prepares the **V2 multi-user support**; everything in English. Amended on December 21, 2026 by the [NestJS migration design](2026-12-21-nestjs-migration-design.md): **NestJS** for the core and the agent, **TypeORM** for Postgres. Amended on December 22, 2026 by the [projects design](2026-12-22-projects-design.md): **projects**, from which tasks are given to agents. Amended the same day by the [profiles design](2026-12-22-profiles-design.md): **profiles and skills read by the core from a Git repository**.

> Architecture diagram: [`docs/images/v1-architecture.png`](../images/v1-architecture.png) (editable source: `v1-architecture.svg`).
>
> Plan for the first milestone: [`docs/plans/2026-12-18-shepod-milestone1-codex-app-server-prototype.md`](../plans/2026-12-18-shepod-milestone1-codex-app-server-prototype.md).
>
> Amended on December 21, 2026 by the [first conversation design](2026-12-21-first-conversation-design.md): the Codex prototype no longer comes before the Claude driver, an agent needs its Claude token to be ready, and svelte-streamdown highlights the code.
>
> Amended on December 23, 2026 by the [provider design](2026-12-22-agent-provider-design.md), which prevails here on everything about Codex: the login is made in the agent and `SHEPOD_CODEX_AUTH_JSON` no longer exists, so no Secret holds or imports the session; the disk of a Codex agent holds this session and is no longer disposable; Shepod's tools need no server on `127.0.0.1`.
>
> Amended on December 26, 2026 by the [design of the turns' resumption](2026-12-26-turns-resume-design.md), which settles the sequence numbers, the acknowledgements and the resending.
>
> Amended on December 27, 2026 by the [design of the changes of an agent](2026-12-27-agent-changes-design.md): the changes view reads every Git repository of the conversation's folder, on demand, since the worktrees do not exist yet.
>
> Amended on December 27, 2026 by the [design of the details of a command](2026-12-27-command-details-design.md): the core stores what a command printed, cut and without the tokens that Shepod knows, and gives it on a click.
>
> Amended on December 27, 2026 by the [design of the work of a sub-agent](2026-12-27-subagent-work-design.md): the steps of a sub-agent are events of the conversation, shown below its line.

## Intent

**Shepod** (from _shepherd_ and _pod_: the shepherd of pods) is the name of the harness. It is a **public, open source project** (user's decision): everyone installs it on their own infrastructure. In V1, **one installation serves a single person**. Support for several users will come in V2, and V1 is designed to prepare for it (see "9. Prepare the V2 multi-user support"). V1 only covers **personal use**, with Claude and Codex agents on the subscriptions of the person who installs it. Professional use, with a Copilot agent, is postponed to a later version (user's decision).

V1 is a harness usable day to day, **deployed at the user's place, on Kubernetes or with Docker Compose** (user's decision: both are fine), with a fixed number of agents. An agent can also run outside these two targets: in an image derived from the project's image, in another image with one more layer, or on a VM or a VPS (user's decision). **An environment (pod, container or VM) runs only one agent** (user's decision). It is written **in a new repository, without reusing the POC code** (user's decision). The POC only serves as a reference: for the expected behavior, and for the mistakes not to repeat (see "Lessons from the POC").

What the harness brings beyond the vendors' tools: a single screen for several providers, hosting on one's own infrastructure with control over network egress, and isolation of agents from each other.

Four ideas drive V1:

1. **Each agent holds its own secrets** in V1, to keep things simple (user's decision): its model credential and GitHub access are environment variables of its process (set on its container, or in its systemd unit on a VM), and only it receives them. The core only holds its own. Isolation is between agents, done by the orchestrator (Kubernetes namespaces or per-service secrets in Compose).
2. **The agent works with git and gh like a developer.** There are no harness tools to open a repository or a PR.
3. **As little state as possible.** The core keeps its state in Postgres and has no disk. An agent's disk is a disposable cache: if it is lost, the agent starts over.
4. **One language, one contract.** Core, agent and front end are in TypeScript and share the protocol's zod schemas, from which the OpenAPI documents of the HTTP APIs are generated. The code specific to each SDK sits behind a common interface, where Copilot can plug in later.

## Stack

Chosen after two rounds of challenge (independent reviews, then a comparison of complete stacks for a new repository).

**The deciding constraint:** Claude's agent SDK only exists in TypeScript and Python. Codex has an official TypeScript SDK, and `codex app-server` (JSON-RPC) has no official Python SDK. The agent is therefore in TypeScript. Writing the core in another language would add a second language and a contract to duplicate.

| Item       | Choice                                                                                                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Repository | **pnpm monorepo** `shepod`: `packages/common`, `packages/core`, `packages/agent`, `packages/front` (`@jbwittner/…` packages), each separable like a Maven module; versions centralized in a pnpm catalog, plus `deploy/k8s/` (Kustomize base) and `deploy/compose/` (Docker Compose)                                                       |
| Runtime    | Current **Node LTS**, which runs TypeScript without any extra tool                                                                                                                                                                                                                                                                         |
| Contract   | **zod**, in two contracts kept in one shared package, `common`: `agent-protocol` (core ↔ agent) and `front-api` (core ↔ front). The HTTP APIs are described in **OpenAPI 3.1**, generated from the zod schemas by **zod-openapi** (code-first)                                                                                             |
| Core       | **NestJS** on Express (HTTP, SSE, cookies, security headers, body size limit, validation with the contracts' zod schemas). Agent WebSocket on **`ws`**, in a Nest provider                                                                                                                                                                 |
| Database   | **Postgres**, with **TypeORM** (`@nestjs/typeorm`) for the schema and migrations, and **`@nestjs/terminus`** for its readiness check                                                                                                                                                                                                       |
| Front end  | **SvelteKit (Svelte 5) in static mode** (`adapter-static`, no server rendering), built by Vite and served by the core. **shadcn-svelte** (Bits UI) + **Tailwind**. **Svelte AI Elements** for the chat components, copied and adapted. **svelte-streamdown** for streaming Markdown, highlighted code included, **xterm** for the terminal |
| Agent      | **Claude Agent** SDK; for Codex, `codex app-server`, chosen after the prototype. HTTP status API on **NestJS**                                                                                                                                                                                                                             |
| Tooling    | **Vitest** for tests, **ESLint** (typescript-eslint, rules that read the types) for lint, **Prettier** for formatting (ESLint and Prettier replaced Biome on 2026-12-21)                                                                                                                                                                   |
| Deployment | **Kubernetes** (Kustomize, one Deployment per agent) **or Docker Compose** (one service per agent). Same images, same secret paths. A worker can also run in another image or on a VM, installed from the **npm package** `@jbwittner/shepod-agent`                                                                                        |

**Rejected:**

| Rejected                            | Why                                                                                                                                                                                                                                                                     |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elixir/Phoenix (LiveView)           | The best fit for real time, but a second language, a contract copied by hand, and LiveView duplicates the Svelte front end                                                                                                                                              |
| Go, Python, JVM for the core        | A second language for zero gain in solo use. Python has no official Codex SDK                                                                                                                                                                                           |
| React                               | The chat components (AI Elements, Streamdown) also exist in Svelte, as community ports copied into the repository. The only remaining advantage: agents know React better than Svelte 5                                                                                 |
| htmx                                | The flow of a conversation (deltas, cards that update, Markdown) ends up as a patchwork of fragment swaps and client-side rendering. A Svelte application that receives typed events is simpler, and the strict CSP comes for free                                      |
| Hono, Drizzle                       | Chosen first, replaced on December 21, 2026 by NestJS and TypeORM ([migration design](2026-12-21-nestjs-migration-design.md)): dependency injection, modules and ready-made integrations such as Terminus' database check, at the cost of a compile step in development |
| Bun                                 | The agent SDKs target Node: needless risk                                                                                                                                                                                                                               |
| Redis, NATS, gRPC                   | A single core, a single channel per agent. Postgres (`LISTEN/NOTIFY`) will be enough if several cores ever come                                                                                                                                                         |
| Workflow engine (Temporal, Restate) | A turn runs in the agent. Surviving a core restart is a matter for the protocol (event numbers and resending), not for an engine                                                                                                                                        |
| ACP                                 | Loses sub-agents, workflows, quotas and tool control                                                                                                                                                                                                                    |

## Goals, non-goals, anti-goals

- **Goals**
  1. **The POC features, rewritten:**
     - several conversations in parallel, each bound to an agent;
     - agent profiles;
     - one git worktree per conversation, and the changes view;
     - the terminal in the agent's container;
     - the agent's questions to the user, attachments, `show_file`;
     - sub-agent and workflow cards;
     - cost and quotas.
  2. **Postgres** for all of the core's state, and a core that survives a restart without losing turns in progress.
  3. **A common `AgentDriver` interface** for Claude and Codex.
  4. **Delete a conversation**, with everything that belongs to it.
  5. **git and gh in the container**, with the agent's GitHub secret mounted in its container: PAT or GitHub App, chosen by the profile.
  6. **The model credentials mounted in the agent's container**, including Codex's ChatGPT session, which renews itself on the agent's disk.
  7. **The fixed-agent deployment, on Kubernetes or Docker Compose,** ready to operate: graceful shutdown, resource limits, isolated and verified network, tagged images, `/livez` and `/readyz` on the core and on each agent.
  8. **HTTP APIs described in OpenAPI:** the core's API for the front end, and each agent's API, which lets the core read an agent's state without going through the WebSocket.
  9. **A worker installable in three ways:** the project's base image (used as is or extended with `FROM`), the npm package installed in another image, or the npm package on a VM or a VPS.
  10. **A single agent per environment, and a single instance of each agent,** checked by the worker and by the core.
  11. **A public, versioned release:** public images and packages, semver versions, announced compatibility between core and agents, installation documentation, license and security policy.
  12. **A V1 that prepares the multi-user support** of V2, without implementing it.
  13. **Projects:** describe a project once, then give its tasks to specialized agents already deployed ([projects design](2026-12-22-projects-design.md)).
- **Non-goals (V1)**
  - Professional use and the Copilot agent: postponed. The `AgentDriver` interface is built to accommodate it.
  - Review and delegation between agents: postponed.
  - CPU, memory and swap of the agents in the front end: a separate feature, to design later (user's decision).
  - Reusing the POC code or data.
  - Notifications (Discord) and incoming webhooks. _Changed on December 27, 2026: the [notifications design](2026-12-27-notifications-design.md) adds those of the browser and one outgoing webhook._
  - SSO, multi-user and permissions: planned for V2. V1 prepares for it (point 9 of the design).
  - A hosted service: everyone installs their own instance.
  - Several core replicas.
  - One container per conversation.
  - Diskless agents.
  - A per-domain allowlist for network egress (Cilium `toFQDNs` or proxy).
  - GitHub Enterprise Server.
  - The MCP proxy.
  - A mobile application. The front end only needs to stay readable on a phone.
  - An AsyncAPI description of the WebSocket messages, and a Swagger UI.
  - A monitoring tool that queries the agents: only the core reads their state.
- **Anti-goals** (a failure even if it works)
  - A GitHub token **written to the agent's disk**, in the git config or in the gh config.
  - An agent that obtains a secret of **another** agent, for example by mounting a Secret from another namespace or a Compose secret declared for another service.
  - A secret in an image. _(Secrets are environment variables, never files: user's decision of 2026-12-21, see point 5.)_
  - A git command that waits forever because the agent or the core is dead.
  - A core redeployment that loses turns in progress.
  - A conversation that can no longer move forward because the agent's disk was lost.
  - A conversation deletion without confirmation, or one that suggests nothing will be lost when there are still uncommitted changes or unpushed commits.
  - Text coming from an agent or a repository displayed without being sanitized.
  - Two agents in the same environment, or two instances of the same agent connected to the core at the same time.
  - A secret, an email address or account data published in the public repository, its transcripts or its images.
  - An unsafe default in what is published: a port published on all interfaces, authentication disabled, a sample secret reusable as is.

### Accepted assumptions

- An agent can read all its own secrets from its shell at any time: they are in its container's environment (the worker removes its core token from its own environment, but `docker inspect`, `/proc/1/environ` or the pod's spec still show them). Isolation is **between agents**, not between an agent and its own secrets.
- Codex's ChatGPT session lives on the agent's disposable disk. As soon as Codex has renewed it once, the copy in the Secret is probably stale: its refresh token was replaced. Scenario 4 of milestone 1 confirms it. **Losing the disk therefore almost always means running `codex login` again** and updating the Secret.
- **An agent's disk is disposable.** If it is lost, unpushed work and SDK sessions are lost. The only durable data is in Postgres and in the remote git repositories.
- Repositories are on **github.com**.
- A worker installed outside the project's image (another image, VM, VPS) runs on **Linux**, with Node 24 or later, git and gh installed by the person who installs it. The worker checks these prerequisites and names what is missing.
- On Kubernetes, the user provides Postgres and its backups, as well as the secrets mechanism of their GitOps repository. With Docker Compose, Postgres is a service of the Compose file, with its volume; its backups remain the user's responsibility.

## Approaches

|     | Choice                                           | Chosen                                                                                                                                                                                                                                  | Rejected, and why                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Evolve the POC or start over?                    | **New repository**, without reusing any code (user's decision)                                                                                                                                                                          | **Evolve the POC** in batches of removals and fixes                                                                                                                                                                                                                                  |
| 2   | Language                                         | **All TypeScript** (user's decision)                                                                                                                                                                                                    | **Elixir/Phoenix** for the core and the front end, see "Stack"                                                                                                                                                                                                                       |
| 3   | Front end                                        | **Svelte 5**, an application that receives typed events                                                                                                                                                                                 | **htmx**, see "Stack"                                                                                                                                                                                                                                                                |
| 4   | Where do the secrets live?                       | **In each agent's container** in V1: model credential and GitHub access (user's decisions)                                                                                                                                              | **In the core**, supplied on each turn or each git call: no secret at rest on the agent, but Codex's ChatGPT session must be kept in Postgres, exchanged on each turn and its renewals collected, plus one request to the core per git command. To reconsider after V1               |
| 5   | How does the agent access GitHub?                | **git and gh directly**, with the agent's GitHub secret (user's decision)                                                                                                                                                               | **Harness tools** (`open_repo`, `create_pull_request`): to maintain for each SDK, and poorer than gh                                                                                                                                                                                 |
| 6   | How do git and gh get the token?                 | **Read at startup**: the PAT from its variable, the App token kept in memory by the agent process until 5 minutes before it expires. A changed PAT needs a restart of the pod                                                           | **`gh auth login` or the token in the git config**: the token ends up written to the agent's disk                                                                                                                                                                                    |
| 7   | Where does the state live?                       | **Postgres for the core, a disposable PVC for each agent** (user's decision)                                                                                                                                                            | **SQLite on a PVC**: the core stays stateful. **Diskless agents**: in-progress work would have to be pushed and SDK sessions saved on each turn                                                                                                                                      |
| 8   | Shape of `AgentDriver`                           | **Per session and in both directions**: open or resume, send, receive SDK requests, cancel, delete                                                                                                                                      | **A `runTurn()` that returns a result**, modeled on `codex exec`: it suits neither `app-server` nor Copilot                                                                                                                                                                          |
| 9   | Delete a conversation?                           | **Delete everything**: the history in the core, the folders and branches on the agent (user's decision)                                                                                                                                 | **Archive**, that is keep the history readable and only delete the folders                                                                                                                                                                                                           |
| 10  | One repository or several?                       | **A monorepo**: a contract change is made in one commit, the core and the agent are built from the same commit (both images carry the same SHA), a single CI                                                                            | **One repository per component**: the contracts would have to be published as versioned packages and you would have to track which core and agent versions are compatible                                                                                                            |
| 11  | How to describe the HTTP APIs?                   | **Code-first**: the zod schemas are the source of truth, `openapi.yaml` is generated by zod-openapi, committed and checked by `pnpm check` (user's decision)                                                                            | **Contract-first**: YAML written by hand, types and zod schemas generated. One more generator, a less strict zod than the hand-written one, generated code to commit, and SSE streams poorly supported by generators                                                                 |
| 12  | How to read an agent's state?                    | **An HTTP API on the agent** (port 8082): `/livez` and `/readyz` for the probes, authenticated `/status`, called by **the core alone** with the token it already holds for the agent (user's decisions)                                 | **Through the WebSocket only**: no state at all when the connection drops, precisely when it is needed. **Through `kubectl port-forward` only**: nothing for the core or the front end. **Through a monitoring tool**: one more token, and one more namespace to let into the agents |
| 13  | How to ship the worker?                          | **Two deliverables from the same commit and the same version:** the base image, with a documented image contract, and the npm package `@jbwittner/shepod-agent` with its `shepod-agent` command (user's decision on the cases to cover) | **The image alone**: impossible to install the worker in another image or on a VM. **A single executable (Node SEA)**: it cannot embed `node-pty` or the SDK binaries                                                                                                                |
| 14  | How to guarantee a single agent per environment? | **An abstract Unix socket** reserved at startup, released by the system when the process dies, and the agent's name written on its disk (user's decision on the rule)                                                                   | **A lock file**: it remains after a hard stop and blocks the restart. **The HTTP port**: it is configurable, so a second agent on another port would get through                                                                                                                     |
| 15  | How to prepare the multi-user support?           | **A single authentication gate that yields an actor, and a domain that receives it everywhere**, without a users table in V1 (user's decision to prepare it)                                                                            | **A `user_id` column from V1**: a concept to maintain with no use, which a Drizzle migration will add in V2. **Plan nothing**: authentication and permissions would have to be reworked in every route                                                                               |
| 16  | Which contract versions does the core accept?    | **The current version and the previous one**, because a worker installed elsewhere can be one version behind                                                                                                                            | **The exact core version**: each core update would break the workers not yet rebuilt                                                                                                                                                                                                 |
| 17  | Project language?                                | **English everywhere**: docs, code, comments, messages, user interface (user's decision)                                                                                                                                                | **Code and docs in English with a French/English translated UI**: an i18n system from milestone 2 for a single maintainer. **French everywhere**: restricts the audience of a public project                                                                                         |

## Design

### 1. The contracts (`agent-protocol` and `front-api`, in `common`)

- **Two contracts, one per boundary, in one package `common`** (user's decision, 2026-12-21: first two packages, then merged into one, which also holds the JSON logs and the HTTP status codes). Each contract has its own folder, `src/agent-protocol/` and `src/front-api/`. The zod schemas are the source of truth: the TypeScript types and the OpenAPI documents are derived from them, never written separately.
  - **`agent-protocol` (core ↔ agent)**, used by the core and the agent:
    - on the WebSocket: `hello` and the contract version, turns, agent events (`AgentEvent`), requests and responses (changes view, deletion, terminal), sequences and acknowledgments;
    - the **agent's HTTP API** (point 4): `/livez`, `/readyz` and `/status`, described in `packages/common/agent-openapi.yaml`.
  - **`front-api` (core ↔ front)**, used by the core and the front end: JSON request and response bodies, conversation events as the front end receives them over SSE (`ConversationEvent`, with number and date), and the core's `/livez` and `/readyz`. All of it is described in `packages/common/core-openapi.yaml`.
- **OpenAPI, code-first** (user's decision):
  - each contract describes its routes in its folder's `openapi.ts`: method, path, zod schemas of the request and of each response, errors included. Schemas are named there with `.meta({ id })`, to become components of the document;
  - `pnpm generate:openapi` writes one document per contract (OpenAPI 3.1) at the root of `common`, with **zod-openapi**. The file is committed, starts with a "generated, do not edit" comment, and is reviewed in PRs as the contract;
  - `pnpm check` regenerates the document in memory and fails if the committed file differs;
  - the `openapi.ts` files are exported by no entry point that the front end or the agent imports. zod-openapi is a development dependency: at runtime, the contracts depend only on zod;
  - the core serves its document at `GET /openapi.yaml` on port 8080, and the agent serves its own on port 8082. Each reads its document shipped with `common`, which therefore declares both in `files` and exports them. _(My call.)_
  - an SSE route responds with `text/event-stream` and, in its description, points to the component of its events (`ConversationEvent`, or the one of the global stream). We will switch to OpenAPI 3.2's `itemSchema` when zod-openapi supports it. _(My call.)_
  - WebSocket messages are described in zod only: OpenAPI does not describe a WebSocket.
- **One shared package, two contracts.** The front end and the agent both import `common`, but each side keeps its own contract: an agent event and a conversation event stay two schemas, and **the core translates** each `AgentEvent` into a `ConversationEvent`. A core test checks that each `AgentEvent` type has its translation. A plain fact both contracts need (the agent name format) is defined once.
- **At runtime, `common` depends on nothing but zod** and remains usable in the browser (no Node API, no Nest: `JsonLogger` matches Nest's `LoggerService` by shape).
- **Checked boundaries:** `pnpm check` runs `scripts/check-modules.ts`, which rejects any dependency between modules that is not planned.
- **Every schema has its bounds:** `.max()` on strings and file contents, limited array sizes. They appear in the OpenAPI documents (`maxLength`, `maxItems`).
- **Contract version.** The core and an agent can run different versions: during a deployment, but also durably, since a worker installed in another image or on a VM is updated by the person who installs it. The agent announces the contract version, its own version and an instance identifier when it opens the WebSocket (`hello`). **The core accepts the current contract version and the previous one.** It rejects any other version with a clear message, and the agent shows as "incompatible" in the front end instead of exchanging misunderstood messages. `/status` also gives the agent's contract version, which lets the core explain the rejection even when the WebSocket is closed. An agent accepted with a version too old to take turns shows as "needs updating" in the front end. A contract version only changes with a major or minor version of the project, noted in the release notes.

### 2. The core

**Organization.**

- A "conversations and turns" domain module, pure and testable without a network.
- Separate transports: HTTP and SSE (NestJS), agent WebSocket, terminal.
- Two ports: **8080** for the front end (API, SSE streams, built front end, `/livez`, `/readyz`, `/openapi.yaml`), **8081** for the agents. The agent port only accepts the WebSocket.

**Health.**

- `GET /livez` responds 200 as long as the process responds. It does not depend on Postgres: an unavailable database must not make the core restart in a loop.
- `GET /readyz` responds 200 if Postgres answers a simple query within 2 seconds (Terminus' TypeORM ping check), and 503 otherwise. It also responds 503 as soon as shutdown starts (SIGTERM).
- Neither one requires a login: they reveal nothing sensitive, and Kubernetes probes do not send a token.

**Postgres.**

- The connection URL is read from the variable `SHEPOD_DATABASE_URL`, **once at startup**: a missing or malformed URL stops the core, but an unreachable Postgres does not; the connection is retried in the background while `/readyz` answers 503. Where Postgres runs (CloudNativePG, an existing Postgres…) is not the harness's concern.
- Tables, at a minimum: `conversations`, `events`, `files`, `turns` (in progress and pending), `pending_deletions`. Schema and migrations by TypeORM.
- The text deltas of a turn are batched before writing.

**Surviving a restart.**

- Turns in progress and the queue are in `turns`. On restart, the core reloads them. When an agent reconnects, it resends the events the core has not acknowledged, and the turns resume instead of being cancelled.
- The core intercepts SIGTERM: it stops accepting turns, closes the SSE streams cleanly (the front end reconnects on its own) and waits for writes to finish.
- An **agent** that restarts loses its turns in progress. The core marks them as failed with a clear message ("the agent restarted, turn lost").
- **A question from the agent that waits for an answer** is stored in Postgres. After a core restart, the front end shows it again, and the user's answer goes to the agent when it reconnects. On the agent's side, the question keeps waiting while the connection is down, with no delay that makes it fail. _Changed by the [questions design](2026-12-23-questions-design.md): the wait has a limit, which a variable of the agent sets._

**The WebSocket between core and agent.**

- The agent opens the connection to the core with its core token. The agent's only inbound port is that of its HTTP API (point 4), which only the core can reach.
- A ping/pong heartbeat on both sides. A connection that stops responding is closed, and the agent is marked offline.
- Each event sent by the agent carries a **sequence number** per turn. The core acknowledges; the agent keeps in memory what is not acknowledged and resends it on reconnection.
- A typed **request → response** layer serves all requests between core and agent. Each request has an identifier, a maximum delay and an explicit error when the delay is exceeded.
- The core always answers for the agent bound to the connection's core token, never for a name read from the message.
- **A single instance per agent.** The `hello` carries an instance identifier, drawn at random on each worker startup.
  - If the same instance reconnects, its new connection replaces the old one.
  - If another instance shows up with the token of an agent already online, the core rejects it with a clear message ("this agent is already connected from another instance"). The rejected agent keeps this reason in its `/status`, and the front end shows the conflict.
  - When the first instance disappears (heartbeat without response), the next one is accepted.
- `maxPayload` on the WebSocket server, in addition to the schema bounds.
- **The terminal must not slow the conversations.** A large output, such as a `cat` of a log, would otherwise share the connection with the events of the turns. Two options, left to the builder:
  - a **WebSocket dedicated to the terminal**, on the same port 8081, with the same core token;
  - or **flow control** on the terminal's channel: a window of unacknowledged bytes, and the PTY paused while it is full.

  Either way, the events of the turns keep priority.

- `wss://` as soon as an agent runs outside the core's private network.

**Agent state, without the WebSocket.**

- The core knows its agents through `SHEPOD_CORE_TOKENS`, one `<agent>=<token>` entry per agent, read at startup: adding an agent needs a restart of the core, unless the entries are in the file of `SHEPOD_CORE_TOKENS_FILE` (exception of 2026-12-22, see "The secrets"). It finds the address of their HTTP API through a URL template in its configuration, `AGENT_URL_TEMPLATE`, for example `http://agent.shepod-agent-{agent}.svc:8082` on Kubernetes or `http://agent-{agent}:8082` in Compose. This URL is not a secret. _(My call.)_ An agent that runs outside the core's private network is reached over `https://`, just as its WebSocket then switches to `wss://`.
- **The core only calls the agents it knows.** The `{agent}` name received from the front end is validated by the agent name schema, then looked up among the agents of `SHEPOD_CORE_TOKENS`. An unknown name gets a 404, and only a known name is put into the URL template. The front end therefore cannot make the core call an address of its choosing.
- It calls `GET /status` on the agent with that agent's core token (`Authorization: Bearer`), with a short delay, and validates the response with the contract schema.
- It calls it in two cases:
  - every 30 seconds, as long as the agent's WebSocket is closed _(my call)_. The "no periodic polling" rule of point 3 applies between the front end and the core: the front end receives this state through the global SSE stream;
  - on demand, when the front end opens an agent's details. `GET /api/agents/{agent}/status` then relays the validated response.
- The global SSE stream then distinguishes three states of an offline agent:
  - **disconnected**, with the reason read from `/status`: token rejected, incompatible contract version, another instance already connected, core unreachable from the agent;
  - **not ready**, with the missing secrets, by name;
  - **unreachable**, if `/status` does not respond.

**Profiles.** _Replaced by the [profiles design](2026-12-22-profiles-design.md): the core reads them from a Git repository, whose `shepod.yaml` says which profile and which skills each agent uses._

- One folder per agent: `profiles/<agent>/` with `profile.yaml`, `SOUL.md` (identity, at the top of the instructions), `skills/` and `agents/` (Claude Code plugin format).
- `profile.yaml`: `description`, `provider` (`claude` or `codex`), `model`, `effort`, `permissions` (`all` or `read-only`), `maxTurns`, `github` (see point 5).
- The core rereads and validates the profiles on each turn, and sends each agent its own profile with the turn. Symbolic links are never followed, and the total size is bounded.

### 3. The front end (`front`)

- **A SvelteKit application in static mode,** served by the core on the same origin as the API: no CORS, `SameSite=Strict` cookie without configuration. The core produces no HTML.
- **In development,** the Vite server runs separately, with hot reload, and proxies `/api` to the local core.
- **Login:** a front token, exchanged for an `HttpOnly`, `Secure`, `SameSite=Strict` cookie. The core checks the `Origin` header on every request that modifies something.
- **One SSE stream per open conversation,** with `Last-Event-ID`: opening a conversation means loading its events then following the stream from the last one. **A global SSE stream** for the list of agents (online or not) and conversations. No periodic polling.
- **Rendering:** Markdown is rendered as it streams by svelte-streamdown, which handles a code block that is still open, and sanitized (no raw HTML coming from an agent or a repository is executed); links open in a new tab with `noopener`. Code highlighted by svelte-streamdown's own highlighter, with a copy button. _svelte-streamdown is a community port: check its activity before committing to it; fallback: marked + DOMPurify._
- **Strict CSP:** no `unsafe-eval`, no `unsafe-inline` for scripts.
- **Components:** shadcn-svelte for the structure (sidebar, dialogs, menus, tabs, notifications). For the conversation, the Svelte AI Elements components (conversation, messages, input area) are copied into the repository and adapted to our events, without reusing their message format. The tool, sub-agent and workflow cards, the questions and the files are homemade.
- **Screens:** the list of conversations and agents, a conversation, the changes view, the terminal. Readable on a phone.

### 4. The agent and `AgentDriver`

**Prototype before the Codex driver: `codex app-server` (milestone 1, moved to the start of milestone 3).** The Claude driver was built first, so `AgentDriver` stays provisional until then.

- **Before freezing `AgentDriver`,** a disposable prototype of the Codex driver on `codex app-server` (JSON-RPC, in the same binary as Codex). This mode brings:
  - a single process per agent;
  - native questions (`item/tool/requestUserInput`);
  - quotas (`account/rateLimits/updated`);
  - thread deletion (`thread/delete`);
  - a `cwd` and instructions specific to each thread.
- **The prototype must check:**
  - that a complete turn goes through, with a question and a resume;
  - that quotas come through;
  - that `requestUserInput` does fire with `approvalPolicy: never`;
  - that `app-server` renews the ChatGPT session itself in its `CODEX_HOME`, on the agent's disk.
- **The choice: the Codex driver uses `app-server`** (owner's decision). The prototype's rule gave the Codex SDK, because an interrupted turn leaves its command running; a second, experimental call removes it. The [results](../../spikes/codex-app-server/RESULTS.md) hold the evidence and what changes in `AgentDriver`.
- **The known risk:** `app-server` is marked `[experimental]` in the CLI.

**The interface.**

- **Location:** `agent/src/drivers/claude.ts` and `codex.ts`. The code common to a turn stays outside the drivers: profile, worktree, attachments, harness tools.
- **Contract:**
  - open or resume a session, which returns a handle;
  - send a message, which returns a stream of events;
  - receive SDK requests (question, credentials, tool);
  - cancel;
  - delete the session.
- **Credentials:** the driver hands the agent's secret to the SDK: the Claude token, read at startup, passed in the SDK's `env` on each turn, the Codex session in its `CODEX_HOME` (point 5). Commands launched by the agent do not receive these variables, insofar as the SDK allows it.
  - _Nuance with the anti-goals:_ the `env` passed to the SDK is not the container's environment, and the token is written nowhere. If the SDK still passes this variable to the commands it launches (Claude Code's Bash tool), the accepted assumption covers it: an agent can read its own secrets anyway. To check during milestone 2a and to note, without blocking.
- **Declared capabilities,** for example native questions, sub-agents, quotas, terminal.
  - A missing **security** capability blocks the turn, such as a limit of a profile that the provider cannot apply. The `read-only` agents planned here [were removed](2026-12-27-read-only-design.md).
  - A missing **display** capability only makes the corresponding card disappear.
- **Lost session:** if the resume fails because the SDK session no longer exists (disk lost), the driver opens a new session. The conversation shows "context lost: the agent starts over".
- **Tests:** a conformance suite common to the drivers, which replays **real recorded exchanges** with each SDK, not SDKs mocked by hand.

**Harness tools.** `show_file` (show a file in the conversation), and `ask_user` for an SDK without native questions. They are served by an in-process MCP server for Claude, and on `127.0.0.1` for Codex.

**The agent's HTTP API.**

- A NestJS server on port **8082**, described by `packages/common/agent-openapi.yaml` (point 1). It only reads: only `GET`s, no body accepted, nothing that modifies the agent.
- `GET /livez`: 200 as long as the process responds. It depends **neither on the WebSocket nor on the core**: a stopped or redeployed core must not make the agents restart, which would make them lose their turns in progress.
- `GET /readyz`: 200 when the agent can work, 503 otherwise, with the **names** of the missing items. It checks:
  - that `SHEPOD_CORE_TOKEN` is set;
  - that `/home/node` is writable;
  - that the secrets of the last profile received are present. This profile is kept on the agent's disk, since the core sends it with each turn. On first startup, before any turn, only `SHEPOD_CORE_TOKEN` is checked. _(My call.)_ Until profiles say which SDK an agent uses, `SHEPOD_CLAUDE_OAUTH_TOKEN` is required too.
  - that the required tools are there: Node version, git, gh, and the Codex binary for an `sdk: codex` profile.

  It does not depend on the WebSocket either.

- `GET /status`, authenticated. It gives:
  - the agent's name, its version, the contract version, the commit SHA, the instance identifier, how it is installed (project image, npm package), the startup time;
  - the WebSocket state: connected or not, since when, and the last error (token rejected, incompatible version, core unreachable);
  - the turns in progress, with their conversation and start time;
  - the number of unacknowledged events;
  - the usage of `/home/node`;
  - the secrets present or missing, **by name**;
  - the required tools, present or missing, with their version;
  - the optional ones, such as `node-pty`, present or missing with the reason. They never make `/readyz` answer 503: an agent without a terminal can still work.

  It never gives the content of a secret, nor the text of a conversation.

- **Authentication of `/status`:** the `Authorization: Bearer` header is compared in constant time with `SHEPOD_CORE_TOKEN`, read at startup. It is the token the core already holds for this agent: no new secret. Without the right token, the response is 401, without details.
- `GET /livez`, `GET /readyz` and `GET /openapi.yaml` require no token: probes do not send one, and they reveal nothing sensitive.

**Where the worker runs.**

- **Three ways to install it** (user's decision), covered by the same documentation and checked with each version:
  1. **the project's base image**, as is or extended with `FROM` to add the tools of one's repositories (JDK, Python…);
  2. **the npm package `@jbwittner/shepod-agent` in another image**, with one more layer;
  3. **the npm package on a VM or a VPS**, launched by the provided systemd unit.
- **The base image contract,** documented and stable across minor versions:
  - the `node` user (uid 1000), with `HOME=/home/node` as the agent's disk;
  - secrets read from environment variables (point 5);
  - port 8082;
  - the `shepod-agent` entry point;
  - git, gh, the SDKs and `node-pty` installed, and `sudo` available (point 7).

  To extend it: switch to `USER root`, install your tools, then switch back to `USER node`. End with `RUN shepod-agent doctor --no-secrets`, so that a missing tool fails the image build rather than the deployment.

- **Configuration through environment variables** _(names are my call)_; the secrets are variables too (point 5):
  - `SHEPOD_AGENT_NAME`: the agent's name;
  - `SHEPOD_CORE_URL`: the address of the core's WebSocket;
  - `SHEPOD_HTTP_PORT`: the HTTP API port, 8082 by default.

  The agent's disk is always its `HOME`.

- **Prerequisites outside the project's image:** Linux, Node 24 or later, git and gh. The worker checks these prerequisites at startup and names what is missing in `/readyz` and `/status`. It still starts its HTTP API, so that the core can say what is missing.
- **`shepod-agent doctor`** (user's decision) runs, without starting the agent, the checks the worker makes at startup: Node, git and gh versions, the secrets, and the optional `node-pty`.
  - It prints each check and exits with an error if something required is missing. An optional item missing is only reported.
  - With `--no-secrets`, it skips the secrets, which are not mounted while an image is built.
  - It shares its checks with `/readyz` and `/status`, so the three always agree.
  - Where it is used: at the end of a derived image's Dockerfile, and on a VM before enabling the systemd unit.
- **`node-pty` is optional** (user's decision). It is an optional dependency of the npm package, prebuilt for amd64 and arm64, and always present in the project's base image.
  - Where it cannot be installed or loaded (Alpine, an architecture without a prebuilt binary, no build tools), the worker still starts, without the "terminal" capability.
  - The front end then shows why rather than hiding the terminal silently: "terminal unavailable: node-pty could not be installed". `/status` lists it as missing, with the reason.
- **On a VM or a VPS:**
  - a single agent per VM (next point);
  - the worker runs under a dedicated user, **without `sudo`**. Its secrets are files in mode `0400` owned by that user;
  - the provided systemd unit restarts the worker if it stops and gives it time for the graceful shutdown;
  - the core and the agent preferably reach each other through a VPN (WireGuard, Tailscale…). Otherwise, the agent reaches the core over `wss://` and the core reaches the agent over `https://`, behind a firewall that only lets the core in on port 8082;
  - there is no NetworkPolicy: the agent's network egress depends on the VM's firewall. The documentation gives the rules equivalent to the Kubernetes ones.

**A single agent per environment** (user's decision).

- **At startup, before anything else,** the worker reserves the abstract Unix socket `shepod-agent`. It is specific to the network namespace: there is one per pod, one per container, and one for a whole VM, whatever the Unix user. If it is already taken, the worker stops with the message "an agent is already running in this environment".
- The system releases this socket when the process dies, even abruptly. So there is never a stale lock left that would block a restart.
- **The disk keeps its agent's name.** On first startup, the worker writes its name to `~/.shepod/agent`. If it later starts under another name on the same disk, it refuses. An agent thus never inherits the worktrees, sessions or `CODEX_HOME` of another.
- Outside Linux, for example for development on macOS, the abstract socket does not exist. A lock file with the PID, checked at startup, replaces it. _(My call.)_
- The core additionally guarantees that an agent runs as a single instance only (point 2).

**Worktrees.**

- One shared clone per repository in `~/repos`, one worktree per conversation in `~/sessions/<id>`, on the `agent/<id>` branch.
- A missing worktree is recreated from `agent/<id>` if the branch exists on the remote repository, otherwise from the default branch.
- **The changes view:** the core requests it from the agent, which returns the diff of the worktree against its base, untracked files included: a file the agent created shows up there, without opening the terminal.

**Repository instructions: followed by all agents** (user's decision). The agent reads the whole repository anyway, so ignoring these files would not protect it from a booby-trapped instruction.

- Claude loads the repository's `CLAUDE.md` with `settingSources: ["project"]`. This setting also loads `.claude/settings.json`, and therefore the repository's hooks. This is accepted, since the agent already runs the repository's code. _Changed by the [provider design](2026-12-22-agent-provider-design.md#the-trusted-repositories): only for the repositories that the profile trusts._
- Codex reads `AGENTS.md`.
- The profile's `SOUL.md` and skills are added to these instructions.

**Instructions given to the agent:** use git and gh, never push to the default branch, clone another repository into the conversation's folder.

### 5. The secrets

**Where they are.**

| Variable                    | Set on    | For                                                                                        |
| --------------------------- | --------- | ------------------------------------------------------------------------------------------ |
| `SHEPOD_DATABASE_URL`       | the core  | connection to Postgres                                                                     |
| `SHEPOD_CORE_TOKENS`        | the core  | each agent's token, as `<agent>=<token>` entries: check it, and call the agent's `/status` |
| `SHEPOD_FRONT_TOKEN`        | the core  | front end login                                                                            |
| `SHEPOD_CORE_TOKEN`         | the agent | connection to the core, and checking of calls to `/status`                                 |
| `SHEPOD_CLAUDE_OAUTH_TOKEN` | the agent | `sdk: claude` profile (token from `claude setup-token`)                                    |
| `SHEPOD_CODEX_AUTH_JSON`    | the agent | `sdk: codex` profile (content of the `auth.json` of `codex login`), **import only**        |
| `SHEPOD_GITHUB_PAT`         | the agent | `github.auth: pat` profile                                                                 |
| `SHEPOD_GITHUB_APP_KEY`     | the agent | `github.auth: app` profile                                                                 |

- **Environment variables, never files** (user's decision of 2026-12-21, which replaces files under `/run/secrets/`): from `secretKeyRef` or `envFrom` on Kubernetes, from the `.env` file that `init-secrets.sh` writes with Compose, from the systemd unit's `EnvironmentFile` on a VM. Only `SHEPOD_CORE_TOKEN`, `SHEPOD_CORE_TOKENS` and `SHEPOD_DATABASE_URL` exist today; the names of the others are planned.
- **One exception, the agents' tokens** (user's decision of 2026-12-22): `SHEPOD_CORE_TOKENS_FILE` may name a file of the same entries as `SHEPOD_CORE_TOKENS`, which the core reads again each time an agent connects. Adding an agent then loses no turn in progress. The variable stays, for Compose.
- **Read at startup.** The core and the worker read their secrets once, then remove them from their own environment, so that no child process (an SDK's shell, a tool) inherits them. Accepted cost: adding an agent, or changing a token, a password or a credential, needs a restart of the process (the pod on Kubernetes, the container with Compose).
- An agent's secrets are given to it alone: in its namespace on Kubernetes, declared for its service only in Compose.
- The core never sees the model credentials or the GitHub access.
- **Missing secret:** the agent checks at startup, and at the start of each turn, that the secrets required by its profile are there. If one is missing, the turn fails with a message that names the variable.

**Claude token.** Read at startup and passed in the SDK's `env` on each turn: a changed token needs a restart of the agent.

**Codex's ChatGPT session.**

- Codex renews its session by replacing `auth.json` with a new file. Since the Secret is read-only, the agent **imports** `SHEPOD_CODEX_AUTH_JSON` into the agent's `CODEX_HOME`, on its disk: on first startup, and at each startup where its content changed (new `codex login`), detected by the hash of its content. Codex then renews the session in place.
- **With `app-server`, chosen after the prototype,** a single process uses this `CODEX_HOME`: a single renewal at a time. Codex replaces `auth.json` at each renewal, and the agent must not stop it meanwhile ([results](../../spikes/codex-app-server/RESULTS.md)). The [provider design](2026-12-22-agent-provider-design.md) replaces the import above with a login made in the agent.
- **Expired or invalid session:** the turn fails with a message that says to run `codex login` again in the agent.
- **After losing the disk,** the agent has no session left: it is not ready until a new login, and the front end says so.

**GitHub token.**

- **Profile:** `github: { auth: "pat" }` or `github: { auth: "app", appId, installationId }`.
- **In the agent,** a single function `getGitHubToken()`, depending on the profile:
  - in `pat`, it uses `SHEPOD_GITHUB_PAT`, read at startup: a changed PAT needs a restart of the agent;
  - in `app`, it creates an installation token with `SHEPOD_GITHUB_APP_KEY`, valid for all repositories of the installation, and keeps it **in memory** until 5 minutes before it expires.
- **It serves two purposes:**
  - a git credential helper, configured for `https://github.com` only, which stores nothing;
  - a wrapper around `gh`, which sets `GH_TOKEN` for the launched command only.

  They work for the agent's commands as well as for the terminal. The token is never written to the git config or the gh config (no `gh auth login`).

- **Commit identity:**
  - in `app`, the App's bot: `<slug>[bot]` and its noreply address;
  - in `pat`, the PAT owner, read by the agent via `GET /user`, with their noreply address.
- **Private repositories:** a conversation's repository can be private, since the first `fetch` goes through the credential helper.

### 6. Deleting a conversation, and the lost disk

**Deletion.**

- **Front end.** A "Delete" action on a conversation. The core first asks the agent what would be lost:
  - modified or untracked files;
  - commits that are on no remote branch (`--not --remotes`).

  The check covers all git repositories in the conversation's folder, including the ones the agent cloned itself, and all branches created in its worktree. The confirmation dialog lists these items, or says there are none.

- **Core.**
  - It stops the turn in progress if there is one.
  - It deletes the conversation, its events, its files and its turns.
  - It records the deletion in `pending_deletions` and sends it to the agent.
- **Agent.** It deletes:
  - the `~/sessions/<id>` folder and the `<id>--*` folders;
  - the `agent/<id>` branch and the other branches created in the worktree;
  - the conversation's Codex folder if it exists;
  - the SDK session, through the driver.

  The shared clone stays.

- **Agent offline or not responding:** you can still delete, and the confirmation says "Cannot check what would be lost: the agent is not responding". The deletion is sent when the agent reconnects.
- **"Clear all"** follows the same rule.

**The lost disk.** Worktree recreated and SDK session replaced, as described in point 4.

### 7. Deployment and operations

Two targets, chosen by the user: **Kubernetes** and **Docker Compose**. They use the same images, the same secret variables, the same agent disk (`/home/node`) and the same ports.

**Common to both.**

- **Three deliverables, built from the same commit and carrying the same version:** the core image (with the built front end, without the SDKs), the agent base image (with the SDKs, git, `gh` and `node-pty`) and the worker npm package (point 4).
- **Multi-arch** (amd64, arm64). Native dependencies are installed on the target architecture.
- In the base image, the agent runs as the `node` user (uid 1000), `HOME=/home/node`.
- **Tags by semver version and by SHA,** never `:latest`. The project's manifests pin a version; a derived image starts from a version (`FROM …:1.4.0`). Renovate updates the dependencies and the base images.
- `/livez` and `/readyz` on the core (port 8080) and on each agent (port 8082); JSON logs on stdout; graceful shutdown on SIGTERM.
- **Access to the front end:** preferably through a VPN, keeping the front token as a second factor. The front end opens a root shell in each agent: this is the most sensitive point.
- **Agent disk:** no backup, since it is disposable, but an alert on its usage rate.
- **Monitoring:** an "agent offline" alert, with the reason read from its `/status`, and an alert on disk usage, also read from `/status`. Prometheus is not required.

#### Kubernetes

Manifests in `deploy/k8s/` (Kustomize base, images pinned by Kustomize's `images:`).

**Core** (namespace with Pod Security `restricted`).

- A Deployment with one replica, `Recreate` strategy, **without a PVC**.
- `readOnlyRootFilesystem`.
- `terminationGracePeriodSeconds` long enough for the graceful shutdown.
- A PriorityClass higher than the agents'.
- Requests and limits.
- Secrets passed as environment variables (`secretKeyRef`): `SHEPOD_DATABASE_URL`, `SHEPOD_CORE_TOKENS`, `SHEPOD_FRONT_TOKEN`. A changed Secret takes effect when the pod restarts. The agents' tokens may be mounted as a volume instead (`SHEPOD_CORE_TOKENS_FILE`), to add an agent without a restart.
- `/livez` as liveness, `/readyz` as readiness.
- JSON logs on stdout.

**Agents** (one namespace per agent, Pod Security `baseline`).

- A Deployment with one replica, `Recreate` strategy.
- A **disposable** PVC mounted on `/home/node`, with `fsGroup: 1000`.
- Its Secrets, passed as environment variables (`secretKeyRef`): `SHEPOD_CORE_TOKEN`, its model credential (`SHEPOD_CLAUDE_OAUTH_TOKEN` or `SHEPOD_CODEX_AUTH_JSON`) and its GitHub access (`SHEPOD_GITHUB_PAT` or `SHEPOD_GITHUB_APP_KEY`).
- `automountServiceAccountToken: false`.
- `seccompProfile: RuntimeDefault`.
- Probes on port 8082:
  - `startupProbe` on `/livez`, with headroom for the process startup;
  - `livenessProbe` on `/livez`;
  - `readinessProbe` on `/readyz`.
- A `ClusterIP` Service on port 8082, which the core uses to reach the agent, with `publishNotReadyAddresses: true`. The core must be able to read an agent's `/status` precisely when it is not ready.
- Requests and limits, memory and `ephemeral-storage` included.
- Nodes separate from the core's, by taint or affinity. The agent is root thanks to `sudo`: a container escape must not land on the core's node, nor read the secrets of the other agents that might run on the same node. _(My call: we keep `sudo` in V1 with these protections, and we will remove it later by putting the tools in the image.)_

**Profiles.** A ConfigMap generated by Kustomize, with `disableNameSuffixHash: true` and without `subPath`. Changing a profile restarts no pod, since the core rereads the profiles on each turn.

**NetworkPolicies.**

- **Agents:** they can egress to DNS, the core's port 8081 and the Internet, except private ranges, the cluster CIDR and `169.254.169.254`. Also in IPv6 if the cluster is dual-stack. They accept only one inbound connection: port 8082, from the core pod. The kubelet probes come from the node; the CNI must let them through.
- **Core:** port 8081 is open to the agent namespaces only, and port 8080 to the front end access only. It can egress to DNS, Postgres and port 8082 of the agent namespaces. It does not need the Internet: neither GitHub nor the model providers.
- **Check before each deployment:**
  - **from an agent pod,** these must be unreachable: `core:8080`, `169.254.169.254`, another namespace (including another agent's port 8082), the kubelet and Postgres. These must respond: `core:8081` and the Internet;
  - **from the core pod,** each agent's port 8082 responds. `/status` responds there with 401 without a token, and 200 with the agent's token;
  - each agent's probes pass.

**Secrets.** They go through the mechanism already in place in the user's GitOps repository (ExternalSecret or SOPS).

**Agent disk.** The PVC can be expanded (`allowVolumeExpansion`).

#### Docker Compose

File in `deploy/compose/compose.yaml`, on a machine of the user's. The same file serves for local development, with a `compose.override.yaml` that builds the images from source.

- **Services:** `postgres` (with a named volume), `core`, and one service per agent (`agent-<name>`), each with `restart: unless-stopped`.
- **Secrets:** declared as files (Compose `secrets:`, local files ignored by git); each service receives **only** its own. Changing a secret requires recreating the affected container.
- **Agent disk:** one named volume per agent, mounted on `/home/node`. Deleting it amounts to losing the disk, which is accepted.
- **Core:** `read_only: true` with a `tmpfs` on `/tmp`, `stop_grace_period` long enough for the graceful shutdown, `healthcheck` on `/readyz`, memory and CPU limits. Profiles mounted read-only from a folder on the machine.
- **Agents:** memory and CPU limits, `healthcheck` on `/readyz` (port 8082). The agent keeps `sudo` (same choice as on Kubernetes), so no `no-new-privileges` for it.
- **Networks:**
  - `db`: `postgres` and `core` only;
  - `agents`: `core` and the agents, for the core's port 8081 and the agents' port 8082;
  - the agents egress to the Internet through the default network; the core does not need it;
  - the core's port 8080 is published on the VPN address or on `127.0.0.1`, never on all interfaces;
  - Postgres, the core's port 8081 and the agents' port 8082 are not published.
- **What we lose compared with Kubernetes:** no NetworkPolicies, so the agents can reach the machine's local network and `169.254.169.254`; no separate nodes, so an escape from an agent container reaches the machine that also hosts the core and the other agents' secrets; the agents can reach each other on the `agents` network, so an agent can call another's `/livez` and `/readyz`, but not its `/status`, which is protected by that other agent's token. _My call: accepted for V1; `DOCKER-USER` rules to block private ranges from the agents' network are described in the README, as an option._
- **Check before each deployment:**
  - **from an agent container:** Postgres and `core:8080` unreachable; `core:8081` and the Internet reachable; another agent's `/status` responds 401;
  - **from the core container:** each agent's `/status` responds 200 with its token.

#### VM or VPS

- **Only the worker runs there,** one per VM, installed from the npm package (point 4). The core and Postgres stay on Kubernetes or Compose.
- **A systemd unit** provided in `deploy/systemd/shepod-agent.service`: dedicated user, automatic restart, graceful shutdown delay, configuration variables in an environment file that contains no secret.
- **Network:** preferably a VPN between the core and the VM. The VM's firewall only lets the core in on port 8082, and only lets traffic out to DNS, the core and the Internet, except private ranges and `169.254.169.254`. The documentation gives these rules.
- **Check before going live:**
  - on the VM, `shepod-agent doctor` passes;
  - from the VM, the core's port 8081 is reachable;
  - from the core, the agent's `/status` responds 200 with its token;
  - a second `shepod-agent` launched on the VM, even under another user, refuses to start.

### 8. The public project

**Release** (user's decision: the project is public).

- **Public images** on ghcr.io, multi-arch: the core image and the agent base image.
- **npm packages on the GitHub npm registry** (`npm.pkg.github.com`, user's decision): `@jbwittner/shepod-agent` and `@jbwittner/shepod-common`, which it depends on. They are published together, with the same version.
  - The registry only accepts packages scoped to the repository owner, hence `@jbwittner/…` for every module of the repository.
  - Installing them needs a GitHub token with `read:packages`, even when they are public, and an `.npmrc` that maps `@jbwittner` to `https://npm.pkg.github.com`. The installation guide documents it. The images on ghcr.io need no token once public.
  - A package follows the visibility of the repository it is linked to.
    _(My call: publish the shared package rather than embed it in the agent package, which would require one more bundling tool.)_ `core` and `front` are not published on npm: the core is shipped as an image.
- **One semver version for the whole project:**
  - major: a contract change that the compatibility window does not cover, or a configuration to modify;
  - minor: a new contract version, compatible with the previous one, or a new feature;
  - patch: everything else.
- **One GitHub release per version,** whose notes say whether the contract version changes, what to do to update, and which agent versions the core accepts.

**Branches and continuous integration** (user's decisions).

- **A single long-lived branch, `main`.** Every change goes through a pull request to `main`; there is no `develop` branch, and no release workflow for now. Its design is ready for when it is needed: [release workflow, deferred design](2026-12-20-release-workflow-design.md).
- **The version** is the `version` field of the `package.json` files, the same in every package. `pnpm check` fails if two packages disagree.
- **The CI** is one GitHub Actions workflow, `.github/workflows/ci.yml`, on every pull request, on every push to `main`, once a day, and by hand (user's decision). Its main jobs run one after the other:
  - **When it publishes** (user's decision of 2026-12-29, which replaces a publication at every push to `main`): every day at 3:07 Paris time, the latest commit of `main`; and at any time by hand, on `main` only. A merge publishes nothing, but its checks still run. Publishing every commit made too many versions, up to 9 in a day;
  - **`plan`** names the versions of the commit. Before a publication, it looks for both images and both npm packages on the registries. When all are there, nothing else runs; when some are missing, even after a run that failed halfway, everything is checked and published. An error of a registry fails the run. Any new commit counts, even one that only touches the documentation: there is no list of paths to keep up to date;
  - **`verify`**: `pnpm check` (lint with ESLint and formatting with Prettier, module boundaries and versions, typecheck, tests, build), then gitleaks over the whole history. It then sets the version that `plan` named and packs `@jbwittner/shepod-agent` and `@jbwittner/shepod-common` into tarballs (`pnpm pack`), which it hands to `publish` as a workflow artifact;
  - **`publish`**, which starts only if `verify` passes:
    - on a pull request it is a dry run: it builds the core and agent images without pushing them, and packs the npm packages without publishing them (`npm publish --dry-run`). This is what checks the Dockerfile and the packages;
    - on a push to `main` it is skipped;
    - every day or by hand, it builds the images for amd64 and arm64 and pushes them to ghcr.io with the tag `main-<date>-<sha>`, where `<date>` is the commit's UTC date as `YYYYMMDDHHMMSS` (for example `main-20261220170326-6eb3feb`). There is no moving tag such as `latest` or `main-latest`;
    - the date makes these tags sortable, so that a tool such as Renovate can follow `main` in a deployment repository and propose each new image (user's decision). It is the commit date, not the build date, so that a rerun of the same commit gives the same tag. Renovate reads the tags with a regex versioning, such as `regex:^main-(?<major>\d{8})(?<minor>\d{6})-[0-9a-f]{7}$`, which also ignores the future semver tags;
    - every day or by hand, it then publishes the tarballs of `@jbwittner/shepod-agent` and `@jbwittner/shepod-common` to the GitHub npm registry as `<version>-main-<sha>` (for example `0.1.0-main-3f2a1c9`), under the npm dist-tag `main`, never `latest`.
  - The agent in the image announces that same `<version>-main-<sha>`, which the front end shows. An agent run from the sources, or from an image built without the `VERSION` build argument, announces `<version>-dev`.
  - The npm packages go to the GitHub npm registry, published with the job's own token (`GITHUB_TOKEN` with `packages: write`), as for ghcr.io: there is no npm secret to manage. If publishing fails, the CI fails.
  - **Why two jobs rather than one:** GitHub grants permissions per job, not per step.
    - Only `publish` may write packages (`packages: write`).
    - `publish` neither installs the dependencies nor runs the tests: it publishes the tarballs packed by `verify` as they are, and builds the images inside Docker, where no token is mounted.
    - Building the images in `publish` builds them once per publication, and a pull request checks exactly what `main` will publish.
- **The CI's own safety:**
  - actions and images are pinned by SHA or digest;
  - `verify` has a read-only token; `plan` may also read packages, and `publish` write them;
  - no job of a pull request uses a secret, so pull requests from forks run safely.
- **A new push cancels the run it makes useless** (user's decision), on a pull request as on `main`:
  - a new push to the same branch cancels the `verify` in progress;
  - a daily or manual run is never cancelled, neither by a push to `main` nor by another one: the next one waits for it, so that the images and packages are pushed in commit order, and nothing leaves the core image of a commit without its agent image.
- **Merging:** the protection of `main` requires both jobs to pass.
- **Prerequisites the owner handles:**
  - while the repository is private, the images on ghcr.io and the npm packages stay private too.

**Documentation.**

- One installation guide per target: Kubernetes, Docker Compose, derived image, other image, VM or VPS.
- The base image contract (point 4), the configuration reference (variables and secrets) and the OpenAPI documents.

**Security.**

- A `SECURITY.md`: how to report a vulnerability privately, through GitHub Security Advisories.
- **Safe defaults** (see the anti-goals). The Compose file publishes port 8080 on `127.0.0.1`. The sample secret files contain a value that the core and the agent reject at startup.
- A secret scan (for example gitleaks) in the CI, on every commit.
- **Before making the repository public:**
  - scan the whole history for secrets;
  - review the transcripts and results of milestone 1;
  - the personal email address that signs the existing commits stays in the public history; new commits use a GitHub noreply address (user's decision of 2026-12-22).
- **The license** is Apache-2.0 (user's decision of 2026-12-22).
- The components copied into the repository (Svelte AI Elements, svelte-streamdown or its fallback) keep their license and attribution. It must be compatible with the project's.

### 9. Prepare the V2 multi-user support

V2 will handle several users (user's decision). V1 implements none of it, but it places from now on the points where they will plug in.

- **A single authentication gate.** A core middleware turns the request (the front end cookie) into an **actor**, placed in the request context by a Nest guard. In V1, there is only one actor: the person who installed Shepod. In V2, only this middleware changes (accounts, OIDC…), not the routes.
- **The domain always receives the actor.** Each operation takes it as a parameter and goes through a single authorization function, `can(actor, action, resource)`, which always answers yes in V1. This covers:
  - creating, reading and deleting a conversation;
  - sending a message, answering a question;
  - opening the terminal;
  - reading an agent's state.
- **The SSE streams filter their events by actor, in the same place.** In V1, nothing is filtered.
- **The front end does not assume a single user.** `GET /api/session` returns the logged-in actor, and the front end shows their name.
- **What V1 does not do:** no users table, no `user_id` column, no roles. V2 will add them through a TypeORM migration, and the existing data will be assigned to the first user.
- **What already lends itself to it:** each agent has its own secrets and its own environment. In V2, an agent will belong to a user, and isolation between agents will become isolation between users.
- **To remember for V2:**
  - the terminal gives a shell in the agent, root in the base image: it is the first permission to control;
  - we will have to choose whether profiles are shared or specific to each user;
  - we will need per-user quotas.

## Lessons from the POC

What the POC did and V1 must not do again:

- The GitHub token written to the worktree's git config.
- A WebSocket without `maxPayload`, and a file size checked only after loading it into memory.
- A CSP with `unsafe-eval`, forced by evaluated htmx attributes.
- A session cookie without `Secure`, and a request body read without a limit.
- Turns in progress cancelled when the core restarts.
- The repository instructions ignored by Claude (`settingSources: []`).
- A list of agents and conversations refreshed by polling the server every 3 seconds.
- A hand-written HTTP server (routing by regular expressions) in a single file of nearly 900 lines.

## Milestone order

Each milestone delivers a harness that works end to end.

1. **`codex app-server` prototype,** disposable, outside the repository's packages. It settles the Codex driver and the shape of `AgentDriver`. It no longer comes before milestone 2: it moves to the start of milestone 3.
2. **End-to-end foundation with Claude,** in two steps:
   - **2a. The shortest path:**
     - monorepo, `common` with the two contracts and their generated and checked OpenAPI documents;
     - core: NestJS, Postgres, a plain WebSocket, `/livez` and `/readyz`, authentication gate and actor;
     - agent: `AgentDriver` and the Claude driver with the mounted token, profiles, worktree, configuration through environment variables, HTTP API `/livez`, `/readyz` and `/status`;
     - front end: login, list with agent states, streamed conversation;
     - the Docker Compose file in `deploy/compose/` to run everything locally.
   - **2b. Robustness:**
     - heartbeat, requests → responses, sequences and resending;
     - a single instance per agent, accepted contract versions, a single agent per environment;
     - graceful shutdown, and turns that resume after a core restart;
     - the agent's questions, including those that wait during a restart.
3. **Codex driver:** the prototype of milestone 1 first, then the driver it settles, with the import of the ChatGPT session onto the agent's disk.
4. **GitHub, then projects,** in two steps:
   - **4a. GitHub:** secret in the agent's container (PAT or App), credential helper, `gh` wrapper, commit identity, private repositories;
   - **4b. Projects:** the "Projects" tab, tasks given to an agent, and the project's instructions sent with each turn ([projects design](2026-12-22-projects-design.md)).
5. **The rest of the features,** in two steps:
   - **5a. The agent's work:** changes view, terminal (with its own channel or its flow control), attachments, `show_file`;
   - **5b. Following the work:** sub-agent and workflow cards, cost and quotas.
6. **Deleting a conversation,** and recovery after losing the disk.
7. **Deployment and operations:** Kubernetes and Docker Compose, with the probes, the Service and the NetworkPolicies for the agents' port 8082. The worker outside the project's image: npm package, `shepod-agent doctor`, systemd unit, base image contract, and the check of the three ways to install it.
8. **Public release:** public images and packages, semver releases with their notes, installation guides, `SECURITY.md`, license, secret scan in the CI, and the full review before making the repository public.

## Open questions

Decisions that belong to the user, to settle before the milestone shown.

- **The owner of the images on ghcr.io** (before milestone 8): today `ghcr.io/jbwittner/…`, like the npm scope `@jbwittner`, which the GitHub npm registry ties to the repository owner.

## Left to the builder

- The location of the new repository (its name is `shepod`).
- The transport between the credential helper, the `gh` wrapper and the agent process: HTTP on `127.0.0.1` or Unix socket.
- The batching of text deltas before writing.
- The exact list of `AgentDriver` capabilities and their names.
- The exact maximum sizes: `maxPayload`, file contents, request bodies.
- The rendering of the screens, within the limits of point 3.
- The front end tests: component tests with Vitest, and an end-to-end journey with Playwright. _(My call.)_
- The values of the requests and limits.
- The delay of the core's calls to `/status`, and the delay and thresholds of the probes.
- The detail of the `/status` fields, within the limits of point 4.
- Where the OpenAPI generation script lives (one per contract package or a single one at the root), and the library that writes the YAML.
- The detail of the systemd unit and of the VM's firewall rules.
- The shape of the authorization function and of the actor, within the limits of point 9.
- The location of the deployment files. _My call:_ `deploy/k8s/` (Kustomize base, referenced by the user's GitOps repository) and `deploy/compose/` in the new repository.
