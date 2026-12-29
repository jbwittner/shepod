# Architecture

How the code is organized. The reasons are in the [V1 design](specs/2026-12-18-v1-scope-design.md).

## Modules

```mermaid
flowchart TD
    core["<b>core</b><br/>NestJS, Postgres"] --> common["<b>common</b><br/>contracts, logs"]
    agent["<b>agent</b><br/>NestJS, Claude SDK, Codex"] --> common
    front["<b>front</b><br/>SvelteKit"] --> common
```

| Module   | Role                                                                    |
| -------- | ----------------------------------------------------------------------- |
| `common` | what the others share: contracts, logs, status codes; runs in a browser |
| `core`   | API, agents' WebSocket, Postgres; serves the built front end            |
| `agent`  | runs the conversations with the Claude SDK or Codex                     |
| `front`  | static SvelteKit application                                            |

Each one could move to its own repository, so:

- it imports another only by name: `import { … } from "@jbwittner/shepod-common"`;
- `scripts/check-modules.ts` lists the allowed dependencies;
- `common` imports neither `node:` nor Nest;
- shared values and contracts (zod schemas) live in `common`, and are never retyped.

`common` holds two contracts: `agent-protocol/` (core ↔ agent) and `front-api/` (core ↔ front).

## A message, from end to end

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Core
    participant P as Postgres
    participant A as Agent
    participant S as Claude SDK or Codex
    B->>C: POST the message
    C->>P: store the turn
    C-->>B: 202
    C->>A: turn_start
    A->>S: run in ~/sessions/<conversation>
    loop each event
        S-->>A: message
        A-->>C: event
        C->>P: number and store
        C-->>B: server-sent event
    end
```

| Piece                         | Where                     | Guarantees                                                     |
| ----------------------------- | ------------------------- | -------------------------------------------------------------- |
| `ConversationsService`        | `core/src/conversations/` | an event is stored before it is sent                           |
| `TurnRunner`                  | `agent/src/turns/`        | exactly one final event, whatever the driver does              |
| `ClaudeDriver`, `CodexDriver` | `agent/src/drivers/`      | translate their provider's messages into the contract's events |

- **One turn at a time** per conversation; the next messages wait in the core.
- **A browser that reconnects** asks for what follows its last event.
- **The steps of a sub-agent are in this stream,** each with the tool that shows it: the agent bounds their number ([design](specs/2026-12-27-subagent-work-design.md)).
- **What a command printed is not in this stream:** the core stores it with the event, and gives it when the user opens the command. The agent masks its tokens, then cuts the output ([design](specs/2026-12-27-command-details-design.md)).
- **A lost connection or a restart of the core** ends nothing, see below.
- **A deleted conversation** leaves the core at once. The core then asks its agent to remove the folder and the session, and asks again until the agent confirms it ([design](specs/2026-12-27-manage-conversations-design.md)).

### The files of a message

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Core
    participant P as Postgres
    participant A as Agent
    B->>C: POST each file
    C->>P: store it, linked to no conversation
    B->>C: POST the message, with their ids
    C->>P: link them, in the transaction of the message
    C->>A: turn_start names them, with their SHA-256
    A->>C: GET /attachments/<id>, port 8081
    Note over A: ~/sessions/<conversation>--attachments/<id>/
    A->>A: starts the driver
```

- **The files go over HTTP,** never on the WebSocket, whose messages stay under 1 MiB.
- **`AttachmentsService`** (`core/src/attachments/`) bounds the memory: 2 files in and 2 out at once, the others wait. A file is read from Postgres in pieces of 1 MB.
- **`AttachmentReceiver`** (`agent/src/core-connection/`) checks each file before the model is asked. A file that cannot be had fails the turn; while the core is away, the agent tries again.
- **An image within the limits of the providers goes to the model at once,** and any other file is only named.

The reasons are in the [design](specs/2026-12-27-attachments-design.md).

### When the connection is lost

```mermaid
sequenceDiagram
    participant A as Agent
    participant C as Core
    participant P as Postgres
    A->>C: event 7
    C->>P: store it, with its number
    C->>A: turn_ack 7
    Note over A,C: cut, or restart of the core
    Note over A: goes on, and keeps events 8 and 9
    A->>C: hello, with its turns
    C->>A: welcome: stored up to 7
    A->>C: events 8 and 9
```

- **`TurnOutbox`** (`agent/src/turns/`) numbers the events of each turn, and keeps them until the core has stored them.
- **`AgentTurns`** (`core/src/agents/`) follows the turns of each agent, connected or not.
- **The number is stored with the event,** in one transaction: an event sent twice is stored once.
- **After 15 minutes apart,** both sides give up: the core fails the turn and those that wait, the agent stops its work.
- **A restart of the agent** still loses its turns, since Claude Code or Codex ends with it.

The rules are in the [design](specs/2026-12-26-turns-resume-design.md).

## The provider of an agent

```mermaid
flowchart LR
    variables["SHEPOD_PROVIDER<br/>SHEPOD_MODEL"] --> checks["listMissingRequirements<br/>in the agent"]
    credentials["credentials, on the disk<br/>and in the variables"] --> checks
    checks -->|"hello, agent_update"| registry["AgentRegistry<br/>in the core"]
    checks --> readyz["/readyz<br/>of the agent"]
    registry -->|"provider, models"| front["Front end"]
```

- **An agent has one provider,** `claude-code` or `codex`, whose driver runs its turns.
- **The checks run again** at each `/readyz`, and every 5 seconds for the core: a login file put on the disk or removed is seen without a restart.
- **The core keeps in memory** the last provider and model that each agent announced. It refuses a model that the agent does not offer.
- **A model chosen for a message** goes in `turn_start`; without it, the agent uses its own.

## A Codex agent

```mermaid
flowchart LR
    driver["CodexDriver"] -->|"may a turn start?"| session["CodexSession"]
    session --> lock["DiskLock<br/>~/.shepod/agent.lock"]
    session -->|"starts, restarts, closes"| codex["codex app-server"]
    driver -->|"threads, turns"| codex
    codex <--> login[("~/.codex/auth.json")]
    session -->|"reads"| login
```

- **One Codex serves every conversation.** `CodexSession` alone owns it, its login and its renewal, and decides when a turn may start.
- **The lock comes first:** a second agent on the same disk does not start Codex, since both would use up the same tokens.
- **The login is renewed early,** between two turns, from 30 minutes before it expires. From 10 minutes before, it is renewed while turns run too. New turns wait for a renewal in progress, and so does a shutdown.
- **A new login restarts Codex** once no turn runs. To [change the account](installation.md#change-its-account), stop the agent first.
- **The settings are imposed** at each start and before each message (`codex-settings.ts`); the addresses of the requests are arguments, which win over the file. A command of the agent can still change the rest in between. Every working folder is `untrusted`: a cloned repository starts no program. The driver sends its `AGENTS.md` itself.

The reasons: [provider design](specs/2026-12-22-agent-provider-design.md#codexs-process).

## Profiles from Git

```mermaid
flowchart LR
    git[("Git")] -->|"GitRepository"| read["readConfiguration<br/>validates the commit"]
    read --> service["ConfigurationService<br/>version in use"]
    service <--> db[("Postgres")]
    service --> turns["AgentTurns<br/>ConfigurationSender"]
    turns -->|"WebSocket"| store["ProfileStore, in the agent<br/>~/.shepod/profile/"]
```

- **A new version replaces the previous one in one step,** errors included. A failed check changes nothing.
- **An error stays with its agent;** only a wrong `shepod.yaml` stops them all.
- **Only what the agent lacks is sent.**
- **The sub-agents travel as fields,** not as files: each driver writes the format of its provider, `claude-subagents.ts` for Claude Code, `codex-subagent-files.ts` for Codex.
- **The JSON Schemas of `schemas/`** are generated from the zod schemas that `readConfiguration` uses.
- **A turn takes the version in use when it starts,** and records its commit. It keeps these settings and this `SOUL.md`; only the files of the skills and sub-agents may be newer.

What you can write in the repository: [Profiles and skills](profiles.md).

## NestJS

- **`CoreModule.register(options)` and `AgentModule.register(options)`** build the application from values. `main.ts` reads the environment; tests pass their own values, on port 0.
- **Decorators need a compile step:** SWC in development and in the tests, `tsc` in the build.
- **The core starts without Postgres:** `DatabaseConnector` retries every 5 seconds, then runs the migrations and fails the turns that a previous run left unfinished.
- **The schema only changes through a migration,** in `core/src/database/migrations/`, listed in `database-options.ts`.

## Tools

| What     | Where                 | Good to know                                                               |
| -------- | --------------------- | -------------------------------------------------------------------------- |
| Versions | `pnpm-workspace.yaml` | one catalog; a module writes `"zod": "catalog:"`                           |
| Lint     | `eslint.config.ts`    | one file for every module; reads the types, with TypeScript 6              |
| Format   | `.prettierrc.json`    | Markdown and YAML too                                                      |
| Sources  | `source` condition    | modules read each other's TypeScript in development, `dist/` in production |

## Images

One `Dockerfile`, two targets:

| Target  | Holds                                                 | Does not hold  |
| ------- | ----------------------------------------------------- | -------------- |
| `core`  | the built front end in `/app/front`, `git`            | the SDK, Codex |
| `agent` | the SDK, Codex and its `codex` command, `git`, `sudo` |                |

The agent image is a contract that users [extend](installation.md#extend-the-agent-image).
