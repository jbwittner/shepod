# Shepod V1 · Milestone 1: `codex app-server` prototype — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Replaced on December 22, 2026** by the [Codex prototype plan](2026-12-22-codex-prototype.md). Only the protocol reference below is still used.

**Goal:** know, with evidence, whether Shepod's Codex driver can rely on `codex app-server`, and derive from it the shape of the `AgentDriver` interface.

**Architecture:** a **throwaway** prototype in `spikes/codex-app-server/`. A small, tested JSON-RPC client starts `codex app-server` on stdio and records every exchange in a JSONL file, with tokens redacted. Four scenarios run against the real Codex, signed in to a ChatGPT account, each check one question and write their verdict. A final report decides: `app-server` or the Codex SDK.

**Stack:** Node 24 LTS or newer (TypeScript run directly by Node, with no tooling), `node:test`, `@openai/codex` **0.177.4** (pinned), no other dependency.

**This plan is self-contained.** It is written for a fresh repository, without the original code or the conversation that produced it. Everything you need to know is below: the project context, what the prototype must decide, and the protocol reference taken from version 0.177.4. If Shepod's spec is present in the repository (`docs/specs/2026-12-18-v1-scope-design.md`), it prevails in case of disagreement; its § 4 describes this prototype.

---

## Context

### Shepod in brief

Shepod (from _shepherd_ and _pod_: the shepherd of pods) is a harness for coding agents **for a single person**, deployed at home on Kubernetes or with Docker Compose (same images in both cases). It is not a product.

- **A core** (Node, TypeScript): serves the web front, keeps state in Postgres, relays conversations. It holds no model credentials and no GitHub access.
- **Fixed agents**, one container per agent (a pod in its namespace on Kubernetes, a service on Compose), with a **throwaway** disk on `/home/node`. Each agent opens an outgoing WebSocket to the core and runs the conversations assigned to it, each in a git worktree.
- **Two agent families in V1:** Claude (Claude Agent SDK) and Codex (the user's ChatGPT account).
- **The front** shows conversations live: streamed text, tool and command cards, agent questions to the user, shown files, usage and quotas.

### `AgentDriver`

In the agent, the code specific to each SDK sits behind a common interface, `AgentDriver`. Its target shape, **per session and in both directions**:

- open or resume a session, which returns a handle;
- send a message, which returns a stream of events;
- receive requests from the SDK: question to the user, call to a harness tool;
- cancel a turn;
- delete the session.

The driver declares its **capabilities** (native questions, sub-agents, quotas, read-only…). If resuming fails because the SDK session no longer exists (lost disk), the driver opens a new session and the conversation shows "context lost: the agent starts from scratch".

**The harness tools** the driver must be able to offer the model: `show_file` (show a file from the working directory to the user) and `ask_user` (ask a question, for an SDK that has no native question).

### Codex secrets in V1

Each agent carries its own secrets, mounted as files under `/run/secrets/` in its container (Kubernetes Secret or Compose `secrets:`). For Codex, the secret contains `codex_auth.json`, produced by `codex login` (ChatGPT session). Because Codex renews its session by **rewriting** `auth.json` and a mounted secret is read-only, the agent **copies** this file into its `CODEX_HOME`, on its disk, and Codex then renews it in place. Hence question 5 below.

### Why this prototype

Codex can be driven in two ways:

|                                             | Codex SDK (`@openai/codex-sdk`)       | `codex app-server`                                         |
| ------------------------------------------- | ------------------------------------- | ---------------------------------------------------------- |
| How it works                                | starts `codex exec` for each turn     | a single process, JSON-RPC in both directions on stdio     |
| Questions to the user                       | none native: needs an `ask_user` tool | `item/tool/requestUserInput` (experimental)                |
| Quotas                                      | no                                    | `account/rateLimits/read` and `account/rateLimits/updated` |
| Deleting a conversation                     | delete files by hand                  | `thread/delete`                                            |
| Directory and instructions per conversation | per process                           | per thread (`cwd`, `developerInstructions`)                |
| Harness tools                               | MCP server                            | dynamic tools (`dynamicTools`, experimental) or MCP server |
| Stability                                   | stable                                | marked `[experimental]` in the CLI                         |

`app-server` fits `AgentDriver` much better, but it is experimental. The prototype tells whether it can be relied on.

### What the prototype must decide

1. **A full turn** goes through: files created, streamed text, the repository's `AGENTS.md` followed, usage reported.
2. **A native question** does arrive with `approvalPolicy: "never"`, and the answer is taken into account.
3. **Resuming** a conversation after the process restarts works; a session erased from disk gives a **recognizable error**.
4. **Control**: quotas readable, interrupting a turn, **two conversations in parallel in a single process**, dynamic tools, deleting a conversation.
5. **Renewing the ChatGPT session** is done by `app-server` itself, in its `CODEX_HOME`.

**Decision rule, set in advance:** `app-server` is chosen if the full turn, resuming, interruption, parallel threads and session renewal are `ok`. Otherwise, the Codex driver will use the Codex SDK. A missing native question or missing dynamic tools **do not block**: they are replaced by the `ask_user` tool and a local MCP server.

---

## `codex app-server` protocol reference (version 0.177.4)

Taken with `codex app-server generate-ts`. Task 1 regenerates these types in `spikes/codex-app-server/schema/`: **when in doubt, these files prevail.**

### Transport and lifecycle

- Launch: `codex app-server` (stdio transport by default). Environment variable `CODEX_HOME` = Codex configuration and sessions directory (contains `auth.json` and `sessions/`).
- **One JSON object per line**, in both directions. JSON-RPC 2.0 style but **without the `"jsonrpc"` field**.
  - Request: `{ "id": 1, "method": "thread/start", "params": { … } }`
  - Response: `{ "id": 1, "result": { … } }` or `{ "id": 1, "error": { "code": -32000, "message": "…" } }`
  - Notification (without `id`): `{ "method": "turn/started", "params": { … } }`
  - Server request to the client: like a request, with a server `id`; the client must answer with that same `id`.
- **Startup:** `initialize` request, then the `initialized` **notification** (no parameters), then the other requests.

  ```ts
  type InitializeParams = {
    clientInfo: { name: string; title: string | null; version: string };
    capabilities: InitializeCapabilities | null;
  };
  type InitializeCapabilities = {
    experimentalApi: boolean;
    requestAttestation: boolean;
    requiredHumanApproval?: boolean; /* … */
  };
  ```

  `experimentalApi: true` is **required** for native questions and dynamic tools.

- Useful options: `codex app-server --enable <FEATURE>` / `--disable <FEATURE>` (repeatable).

### Client requests used

```ts
// thread/start → ThreadStartResponse
type ThreadStartParams = {
  model?: string | null; cwd?: string | null;
  approvalPolicy?: "untrusted" | "on-request" | "never" | { granular: {…} } | null;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access" | null;
  config?: { [key: string]: JsonValue } | null;      // config.toml overrides (e.g. mcp_servers)
  baseInstructions?: string | null; developerInstructions?: string | null;
  ephemeral?: boolean | null;
  dynamicTools?: DynamicToolSpec[];                   // experimental, see below
};
type ThreadStartResponse = { thread: Thread; model: string; cwd: string; instructionSources: string[]; approvalPolicy: …; sandbox: …; reasoningEffort: … | null; /* … */ };
type Thread = { id: string; sessionId: string; forkedFromId: string | null; /* … */ };  // id = UUIDv7

// thread/resume → ThreadResumeResponse (same fields as ThreadStartResponse)
type ThreadResumeParams = { threadId: string; cwd?: string | null; approvalPolicy?: …; sandbox?: …; developerInstructions?: string | null; excludeTurns?: boolean; /* … */ };

// thread/delete → {}
type ThreadDeleteParams = { threadId: string };

// turn/start → { turn: Turn }
type TurnStartParams = { threadId: string; input: UserInput[]; cwd?: string | null; approvalPolicy?: …; model?: string | null; /* … */ };
type UserInput =
  | { type: "text"; text: string; text_elements: [] }
  | { type: "localImage"; path: string }
  | { type: "image"; url: string } /* … */;

// turn/interrupt → {}
type TurnInterruptParams = { threadId: string; turnId: string };

// account/read → { account: Account | null; userId: string | null; requiresOpenaiAuth: boolean }
type GetAccountParams = { refreshToken?: boolean };   // true = forced session renewal
type Account = { type: "chatgpt"; email: string | null; planType: …; workspaceName: string | null } | { type: "apiKey" } | /* … */;

// account/rateLimits/read → { rateLimits: RateLimitSnapshot, … } (check in schema/v2/GetAccountRateLimitsResponse.ts)
type RateLimitSnapshot = { limitId: string | null; limitName: string | null; primary: RateLimitWindow | null; secondary: RateLimitWindow | null; planType: … | null; rateLimitReachedType: … | null; /* … */ };
type RateLimitWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };

// experimentalFeature/list → list of experimental features (shape: schema/v2/)
```

Other existing methods, not used here: `thread/fork`, `thread/archive`, `thread/list`, `thread/read`, `thread/turns/list`, `thread/items/list`, `turn/steer`, `model/list`, `skills/list`, `config/read`, `command/exec`, `fs/*`, `gitDiffToRemote`…

### Server requests to the client

| Method                                                                                                                                                      | When                                                                  | Expected response                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `item/tool/requestUserInput`                                                                                                                                | the model asks a question (experimental)                              | `{ answers: { [questionId]: { answers: string[] } } }`                      |
| `item/tool/call`                                                                                                                                            | the model calls a dynamic tool                                        | `{ contentItems: [{ type: "inputText", text: string }], success: boolean }` |
| `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `execCommandApproval`, `applyPatchApproval` | approval requests: must **not** arrive with `approvalPolicy: "never"` | answer with an error and log it                                             |
| `mcpServer/elicitation/request`                                                                                                                             | an MCP server asks for input                                          | not used                                                                    |
| `account/chatgptAuthTokens/refresh`                                                                                                                         | only in the mode where the client supplies the tokens                 | must **not** arrive here                                                    |

```ts
type ToolRequestUserInputParams = {
  threadId: string;
  turnId: string;
  itemId: string;
  questions: ToolRequestUserInputQuestion[];
  isBlocking: boolean;
  autoResolutionMs: number | null;
};
type ToolRequestUserInputQuestion = {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: { label: string; description: string }[] | null;
};
type DynamicToolCallParams = {
  threadId: string;
  turnId: string;
  callId: string;
  namespace: string | null;
  tool: string;
  arguments: JsonValue;
};
type DynamicToolSpec =
  | {
      type: "function";
      name: string;
      description: string;
      inputSchema: JsonValue;
      outputSchema?: JsonValue;
      deferLoading?: boolean;
    }
  | { type: "namespace" /* … */ };
```

### Useful notifications

| Method                                                        | Parameters                                                                                                                                                          | Use for Shepod               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `thread/started`                                              | `{ thread }`                                                                                                                                                        | —                            |
| `turn/started`                                                | `{ threadId, turn }`                                                                                                                                                | start of the turn            |
| `turn/completed`                                              | `{ threadId, turn }`; `turn.status`: `"completed" \| "interrupted" \| "failed" \| "inProgress"`                                                                     | end of the turn              |
| `item/started`, `item/completed`                              | `{ item: ThreadItem, threadId, turnId, startedAtMs \| completedAtMs }`                                                                                              | tool, command and file cards |
| `item/agentMessage/delta`                                     | `{ threadId, turnId, itemId, delta }`                                                                                                                               | streamed text                |
| `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta` | reasoning deltas                                                                                                                                                    | optional                     |
| `item/commandExecution/outputDelta`                           | output of a command                                                                                                                                                 | command card                 |
| `turn/diff/updated`, `turn/plan/updated`                      | diff and plan of the turn                                                                                                                                           | optional                     |
| `thread/tokenUsage/updated`                                   | `{ threadId, turnId, tokenUsage: { total, last, modelContextWindow } }`; detail: `totalTokens, inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens` | usage                        |
| `account/rateLimits/updated`                                  | `{ rateLimits: RateLimitSnapshot }` (partial: merge with the last read)                                                                                             | quotas                       |
| `account/updated`                                             | account changed                                                                                                                                                     | renewal                      |
| `thread/deleted`                                              | `{ threadId }`                                                                                                                                                      | deletion                     |
| `error`                                                       | `{ error: { message, codexErrorInfo, additionalDetails }, willRetry, threadId, turnId }`                                                                            | turn error                   |
| `serverRequest/resolved`                                      | a server request is closed                                                                                                                                          | —                            |

**Item types** (`ThreadItem.type`): `userMessage`, `agentMessage` (`text`), `reasoning` (`summary`, `content`), `plan`, `commandExecution` (`command`, `cwd`, …), `fileChange` (`changes`, `status`), `mcpToolCall` (`server`, `tool`, `arguments`, `status`), `dynamicToolCall` (`tool`, `arguments`, `status`, `contentItems`, `success`), `collabAgentToolCall` and `subAgentActivity` (sub-agents), `webSearch`, `imageView`, `contextCompaction`…

---

## File layout

```
spikes/codex-app-server/
  package.json          dependency @openai/codex 0.177.4, scripts
  README.md             purpose, sign-in, running
  schema/               types generated by codex app-server generate-ts (reference, not imported)
  rpc.ts                JSON-RPC client (task 2)
  rpc.test.ts           tests of the client and the tooling (tasks 2 and 3)
  scenario.ts           shared scenario tooling (task 3)
  scenarios/
    01-turn.ts          task 3
    02-question.ts      task 4
    03-control.ts       task 5
    04-session.ts       task 6
  transcripts/          recorded exchanges, one JSONL file per scenario (committed)
  results/              verdicts, one JSON file per scenario (committed)
  RESULTS.md            report and decision (task 7)
  .codex-home/          the prototype's CODEX_HOME: ChatGPT session (ignored by git)
  work/                 working git repositories created by the scenarios (ignored by git)
```

## Global constraints

- The prototype is **throwaway**: it lives in `spikes/`, and no code in the rest of the project imports it. What remains: `RESULTS.md`, `transcripts/` and `results/`.
- `@openai/codex` is pinned **exactly** to `0.177.4`, the version the reference above is taken from. Do not update it during the milestone.
- No `"jsonrpc"` field in messages. `initialize` then the `initialized` notification before any other request.
- **Secrets:**
  - the ChatGPT sign-in is done **by the user** (task 1, step 5) in `.codex-home/`, ignored by git;
  - the implementer never displays the contents of `auth.json`;
  - every transcript and every result goes through `redact` (task 2), which masks the tokens **and the email address** of the account;
  - task 7 checks for leaks before the last commit.
- The scenarios run **real Codex turns** on the user's ChatGPT quota: keep prompts short.
- TypeScript run by Node: imports with the `.ts` extension, `import type` for types, no `enum` nor constructor parameter properties, no `namespace`.
- Texts, error messages and the report in English.
- Small commits, one per task, messages in the `type: message` format in English.

## Review Focus

1. **A token or the email leaking** into a transcript or a result (`account/read` response, reading `auth.json` in scenario 4): `redact` masks (task 2), task 7 checks by pattern search.
2. **A notification from another thread taken for the current turn's** when two threads run in the same process: `collectTurn` filters by `threadId` and `turnId` (task 3 test, parallel scenario of task 5).
3. **A server request never answered** (unexpected approval despite `approvalPolicy: "never"`) that blocks the turn forever: the client answers with an error to any request without a handler, and each turn has a maximum timeout (tasks 2 and 3).
4. **An `app-server` that dies mid-turn**: pending requests are rejected immediately with a clear error instead of waiting for their timeout (task 2 test).
5. **A scenario that "succeeds" without having checked anything** (expected notification never received): each check explicitly writes `ok`, `ko` or `absent`, and "absent" is never counted as `ok` (task 3).

---

### Task 1: prototype skeleton

The repository already exists and is **initialized as a pnpm monorepo**: `packages/agent-protocol`, `packages/front-api`, `packages/core`, `packages/agent`, `packages/front`, with `pnpm-workspace.yaml` that also includes `spikes/*`. The prototype is therefore a workspace package that **no module imports**. Versions are centralized in the `pnpm-workspace.yaml` catalog (`catalogMode: strict`): the prototype adds `"@openai/codex": "0.177.4"` to the catalog and writes `"@openai/codex": "catalog:"` in its `package.json`. The root provides Biome; `.gitignore` already ignores `spikes/codex-app-server/.codex-home*/` and `spikes/codex-app-server/work/`; `biome.json` ignores the `schema/` directories and tolerates `any` under `spikes/`.

**Files:**

- Create: `spikes/codex-app-server/package.json`, `spikes/codex-app-server/README.md`, `spikes/codex-app-server/schema/`
- Modify: `pnpm-lock.yaml` (via `pnpm install`)

**Interfaces:**

- Produces: `spikes/codex-app-server/node_modules/.bin/codex` (Codex 0.177.4 binary) and `spikes/codex-app-server/.codex-home/auth.json` (ChatGPT session).

- [ ] **Step 1: prerequisites.** Run: `node --version` → `v24` or higher. Run: `pnpm --version` → `12.x` (the version is set by `packageManager` in the root `package.json`; if `pnpm` is not found: `corepack enable pnpm`). Run at the repo root: `pnpm install && pnpm check` → everything passes before starting.
- [ ] **Step 2: prototype package.** `spikes/codex-app-server/package.json`: `"name": "@shepod/spike-codex-app-server"`, `"private": true`, `"type": "module"`, `"dependencies": { "@openai/codex": "catalog:" }` with `"@openai/codex": 0.177.4` (exact version, without `^`) added to the catalog, and `"devDependencies": { "@types/node": "catalog:" }`, `"scripts": { "test": "node --test rpc.test.ts" }`. Then `pnpm install` **at the root**. pnpm may add recent versions to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`: this is expected.
- [ ] **Step 3: the prototype's commands.** Work in `spikes/codex-app-server/` for every command in this plan. The Codex binary is `node_modules/.bin/codex`; `pnpm exec codex …` runs it.
- [ ] **Step 4: check Codex and generate the types.**

  Run: `pnpm exec codex --version` → `codex-cli 0.177.4`.

  Run: `pnpm exec codex app-server generate-ts --out schema`

  Expected: `schema/ClientRequest.ts`, `schema/ServerRequest.ts`, `schema/ServerNotification.ts`, `schema/ClientNotification.ts` and `schema/v2/` exist. Quick consistency check against the reference above: `grep -c '"method": "thread/start"' schema/ClientRequest.ts` → `1`.

- [ ] **Step 5: ChatGPT sign-in, done by the user.** The implementer stops and asks the user to run, themselves, in `spikes/codex-app-server/`:

  ```bash
  CODEX_HOME="$PWD/.codex-home" pnpm exec codex login
  ```

  Without a browser on the machine, see `pnpm exec codex login --help` for sign-in with a code. Expected: `test -f .codex-home/auth.json` succeeds. The implementer does not open this file.

- [ ] **Step 6: the prototype's `README.md`.** Its purpose (the five questions of "What the prototype must decide"), that it is throwaway, the sign-in of step 5, and the command of each scenario (`node scenarios/0X-….ts`).
- [ ] **Step 7: commit.** Check first: `git status --short` lists nothing under `.codex-home` or `work`.

  ```bash
  git add pnpm-lock.yaml pnpm-workspace.yaml spikes/codex-app-server/package.json spikes/codex-app-server/README.md spikes/codex-app-server/schema
  git commit -m "chore: codex app-server prototype skeleton"
  ```

### Task 2: JSON-RPC client over stdio

**Files:**

- Create: `spikes/codex-app-server/rpc.ts`
- Test: `spikes/codex-app-server/rpc.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export type TranscriptEntry = { t: number; dir: "out" | "in"; msg: unknown };
  export type Io = { stdin: NodeJS.WritableStream; stdout: NodeJS.ReadableStream };
  export class RpcError extends Error {
    code: number;
    method: string;
  }
  export class AppServerClient {
    constructor(io: Io, onTranscript?: (e: TranscriptEntry) => void);
    static spawn(opts: {
      codexBin: string;
      codexHome: string;
      transcriptPath: string;
      extraArgs?: string[];
    }): AppServerClient;
    request<R>(method: string, params: unknown, timeoutMs?: number): Promise<R>; // 30_000 ms by default
    notify(method: string, params?: unknown): void;
    onNotification(method: string, handler: (params: any, method: string) => void): void; // "*" = all
    onServerRequest(method: string, handler: (params: any) => unknown | Promise<unknown>): void;
    readonly exited: Promise<number | null>;
    close(): Promise<void>;
  }
  export function redact(msg: unknown): unknown;
  ```

- [ ] **Step 1: write the failing tests**, with two `PassThrough` in place of the process (`node:stream`), in `rpc.test.ts` (`node:test` and `node:assert/strict`):
  - `request matches the response by id, even out of order`: two requests; the test reads the two lines written, checks they do **not** have a `jsonrpc` field, then answers `{id:2,result:"b"}` before `{id:1,result:"a"}` → the promises give `"a"` and `"b"`.
  - `notify writes a message without id`: `notify("initialized")` → the line written is exactly `{"method":"initialized"}`.
  - `an error response rejects with RpcError`: `{id:1,error:{code:-32000,message:"nope"}}` in response to `thread/start` → `RpcError` with `code === -32000`, `method === "thread/start"`, and a `message` that contains `thread/start` and `nope`.
  - `a timeout rejects, the late response is ignored`: `timeoutMs: 20` → rejection with the message `timed out: thread/start`; a response arriving afterwards throws nothing.
  - `notifications go to the method's handler and to "*"`: both handlers receive the parameters; `"*"` also receives the method name.
  - `a server request receives the handler's response`: `{id:"s1",method:"item/tool/requestUserInput",params:{q:1}}` → the client writes `{id:"s1",result:<handler value>}`; a handler that throws `Error("x")` → `{id:"s1",error:{code:-32000,message:"x"}}`.
  - `a server request without a handler receives the -32601 error`.
  - `a message split in two chunks is read only once`.
  - `the end of the stream rejects pending requests`: end `stdout` → rejection with the message `app-server stopped during: turn/start`.
  - `redact masks the tokens and the email`: `redact({tokens:{access_token:"eyJabc",refresh_token:"r"},nested:{apiKey:"k"},account:{email:"a@b.c"},list:["eyJxyz"]})` → `access_token`, `refresh_token`, `apiKey`, `email` and the `list` element are `"[redacted]"`; the original object is not modified.
  - `the transcript receives the redacted messages, in both directions`: a request and its response give two entries, `dir` `"out"` then `"in"`, with sensitive values redacted.
- [ ] **Step 2: run the tests.** Run: `pnpm test` in `spikes/codex-app-server`. Expected: FAIL (`rpc.ts` not found).
- [ ] **Step 3: implement `rpc.ts`.**
  - Line-by-line reading, with a buffer for partial lines. A line that is not JSON goes into the transcript as `{ nonJson: "<line>" }` and is ignored.
  - Increasing integer ids starting from 1. Classify an incoming message as follows: `id` and `method` → server request; `id` without `method` → response; `method` without `id` → notification.
  - `redact`: deep copy; masks the value of the keys `access_token`, `refresh_token`, `id_token`, `accessToken`, `refreshToken`, `idToken`, `apiKey`, `api_key`, `token`, `email`, and any string that starts with `eyJ`.
  - `spawn` starts `codexBin` with the arguments `["app-server", ...extraArgs]`, `env: { ...process.env, CODEX_HOME: codexHome }`, `stdio: ["pipe", "pipe", "inherit"]`, and **appends** each transcript entry as JSONL to `transcriptPath` (directory created if needed). `exited` resolves to the exit code. `close()` closes stdin then waits for `exited`; after 5 s, `SIGTERM`.
- [ ] **Step 4: run the tests again.** Expected: PASS, 11 tests.
- [ ] **Step 5: commit.**

  ```bash
  git add spikes/codex-app-server/rpc.ts spikes/codex-app-server/rpc.test.ts
  git commit -m "feat: JSON-RPC client for codex app-server"
  ```

### Task 3: scenario tooling and scenario 1 "full turn"

**Files:**

- Create: `spikes/codex-app-server/scenario.ts`, `spikes/codex-app-server/scenarios/01-turn.ts`
- Test: add the `collectTurn` and `Checks` tests to `spikes/codex-app-server/rpc.test.ts`

**Interfaces:**

- Consumes: `AppServerClient`, `RpcError` (task 2).
- Produces:

  ```ts
  export const SPIKE_DIR: string; // spikes/codex-app-server directory (from import.meta.dirname)
  export const CODEX_BIN: string; // SPIKE_DIR/node_modules/.bin/codex
  export const CODEX_HOME: string; // SPIKE_DIR/.codex-home
  export async function startClient(
    name: string,
    opts?: { codexHome?: string; extraArgs?: string[] },
  ): Promise<AppServerClient>;
  export function makeWorkRepo(name: string): string;
  export type TurnResult = {
    status: string;
    turnId: string;
    text: string;
    methods: string[];
    itemTypes: string[];
    notifications: { method: string; params: any }[];
  };
  export function collectTurn(
    client: AppServerClient,
    threadId: string,
    input: string,
    opts?: { timeoutMs?: number; onItemStarted?: (item: any, turnId: string) => void },
  ): Promise<TurnResult>;
  export class Checks {
    constructor(name: string);
    ok(label: string, condition: boolean, detail?: unknown): void;
    absent(label: string, detail?: unknown): void;
    note(label: string, detail: unknown): void;
    save(): void;
  }
  ```

  - `startClient`: `AppServerClient.spawn` with the transcript `transcripts/<name>.jsonl` (append: several clients of the same scenario share the file), then `initialize` with `{ clientInfo: { name: "shepod-spike", title: null, version: "0" }, capabilities: { experimentalApi: true, requestAttestation: false } }`, then `notify("initialized")`. Registers a handler that answers with an error to approval requests (list in the reference) and logs them on stderr.
  - `makeWorkRepo`: (re)creates `work/<name>`, `git init -b main`, writes `AGENTS.md` = `End each reply with a line containing exactly AGENTS-MARKER.`, sets local `user.name` / `user.email` (`spike` / `spike@example.invalid`) and makes a commit. Returns the absolute path.
  - `collectTurn`: sends `turn/start { threadId, input: [{ type: "text", text: input, text_elements: [] }] }`, gets `turnId` from the response (`turn.id`), then accumulates the notifications that carry **this** `threadId` and **this** `turnId`, until `turn/completed`. `text` = concatenation of the `item/agentMessage/delta`; `itemTypes` = the `item.type` of the `item/started`. Default timeout: 300 000 ms. Notifications that arrive between sending `turn/start` and its response must not be lost: buffer them and filter them once the `turnId` is known.
  - `Checks.save()`: writes `results/<name>.json` = `[{ label, verdict: "ok" | "ko" | "absent" | "note", detail }]` (passed through `redact`), prints one line per check, and sets `process.exitCode = 1` if there is at least one `ko`.

- [ ] **Step 1: write the failing tests**:
  - `collectTurn ignores notifications from another thread`: a fake client (two `PassThrough`); after `turn/start`, emit an `item/agentMessage/delta` from thread `B`, then one from thread `A` with `delta: "here"`, then `turn/completed` from `A` → `text === "here"`.
  - `collectTurn keeps notifications that arrive before the turn/start response`.
  - `collectTurn rejects after the timeout` with `timeoutMs: 20`.
  - `Checks distinguishes ok, ko and absent`: `ok("a", true)`, `absent("b")`, `save()` → the file contains the `ok` and `absent` verdicts, and `process.exitCode` is not 1; with `ok("c", false)` added → `process.exitCode === 1` (reset it to 0 at the end of the test).
- [ ] **Step 2: run the tests.** Expected: FAIL.
- [ ] **Step 3: implement `scenario.ts`.**
- [ ] **Step 4: run the tests again.** Expected: PASS.
- [ ] **Step 5: write `scenarios/01-turn.ts`.** `startClient("01")`; `thread/start` with `cwd` = `makeWorkRepo("01")`, `approvalPolicy: "never"`, `sandbox: "workspace-write"`, `developerInstructions: "You are a Shepod agent. Answer in English."`; then `collectTurn` with: "Create the file hello.txt containing the word hello, then say in one sentence what you did." Checks:
  - `turn completed`: `status === "completed"`;
  - `file created`: `work/01/hello.txt` contains `hello`;
  - `streamed text`: at least one `item/agentMessage/delta`;
  - `AGENTS.md followed`: the text contains `AGENTS-MARKER` **and** `instructionSources` in the `thread/start` response contains a path ending in `AGENTS.md` (two separate checks);
  - `usage`: at least one `thread/tokenUsage/updated` (otherwise `absent`); `detail` = the last `tokenUsage`;
  - `note` `turn items`: `itemTypes` and the list of `methods` received, for the mapping to Shepod's events.

  End with `client.close()` and `checks.save()`.

- [ ] **Step 6: run the scenario.** Run: `node scenarios/01-turn.ts`. Expected: no `ko`; `transcripts/01.jsonl` and `results/01.json` exist.
- [ ] **Step 7: commit.**

  ```bash
  git add spikes/codex-app-server/scenario.ts spikes/codex-app-server/rpc.test.ts spikes/codex-app-server/scenarios/01-turn.ts spikes/codex-app-server/transcripts/01.jsonl spikes/codex-app-server/results/01.json
  git commit -m "feat: prototype scenario 1, full turn"
  ```

### Task 4: scenario 2 "question, resume, lost session"

**Files:**

- Create: `spikes/codex-app-server/scenarios/02-question.ts`

**Interfaces:**

- Consumes: `startClient`, `makeWorkRepo`, `collectTurn`, `Checks`, `CODEX_HOME` (task 3).

- [ ] **Step 1: the question.**
  - `note` `experimental features`: result of `experimentalFeature/list`.
  - `item/tool/requestUserInput` handler: keep the parameters received and answer `{ answers: { [q.id]: { answers: ["blue"] } } }` for each question.
  - `thread/start` as in scenario 1 (`cwd` = `makeWorkRepo("02")`, `approvalPolicy: "never"`), then the turn: "Before acting, use the request_user_input tool to ask me which color I prefer, with the options red and blue. Then write the chosen color in color.txt."
  - Checks: `native question received with approvalPolicy never`; `answer taken into account` (`work/02/color.txt` contains `blue`); `note` `question shape` = the parameters received (`header`, `question`, `options`, `isOther`, `isSecret`, `isBlocking`).
  - **If the question does not arrive:** look in `experimentalFeature/list` for a feature related to `request_user_input` or to user input; if there is one, try again with `startClient("02", { extraArgs: ["--enable", "<name>"] })` and log the result of both attempts. Do not look further: the report will say "absent".
- [ ] **Step 2: resuming.** `client.close()`; `startClient("02")` (new process); `thread/resume { threadId, cwd }`; then `collectTurn`: "Which color did I choose? Answer in one word." Check `resume after restart`: the text contains `blue`. If the question in step 1 was absent, use instead a turn "Remember the word watermelon." then "Which word were you supposed to remember?".
- [ ] **Step 3: the lost session.** `client.close()`; delete under `CODEX_HOME/sessions/` (recursively) every file whose name contains the `threadId` — if no name contains it, take the files whose **content** contains it (`grep -rl`); `note` `deleted files` = their relative paths; `startClient("02")`; `thread/resume { threadId }`. Check `lost session detected`: the request is rejected; `detail` = `code` and `message` of the `RpcError`. The driver will use it to recognize a lost session.
- [ ] **Step 4: run.** Run: `node scenarios/02-question.ts`. Expected: `results/02.json` exists. A `ko` or an `absent` on the question is a **result** for the report, not a failure to fix.
- [ ] **Step 5: commit** the scenario, `transcripts/02.jsonl` and `results/02.json`. Message: `feat: prototype scenario 2, native question and resume`.

### Task 5: scenario 3 "turn control and harness tools"

**Files:**

- Create: `spikes/codex-app-server/scenarios/03-control.ts`

**Interfaces:**

- Consumes: the same as task 4.

- [ ] **Step 1: quotas.** `account/rateLimits/read` → check `quotas readable` (the response contains at least one `primary` or `secondary` window), `detail` = the response. Throughout the scenario, count the `account/rateLimits/updated` → check `quotas pushed during a turn` at the end of the scenario (otherwise `absent`).
- [ ] **Step 2: interruption.** `thread/start` (`makeWorkRepo("03a")`), then `collectTurn` with "Run the command sleep 60, then answer done." and `onItemStarted`: on the first item of type `commandExecution`, send `turn/interrupt { threadId, turnId }` and record the time. Check `interruption`: `status === "interrupted"` and less than 10 s between sending and `turn/completed`.
- [ ] **Step 3: two threads in the same process.** Two `thread/start` (`makeWorkRepo("03b")` and `makeWorkRepo("03c")`), then two `collectTurn` started **at the same time** with `Promise.all`: "Create a.txt containing AAA" and "Create b.txt containing BBB". Checks `parallel threads`: both turns are `completed`; `work/03b/a.txt` and `work/03c/b.txt` exist, and not the other way around; the first one's text does not contain `BBB`, the second one's does not contain `AAA`.
- [ ] **Step 4: dynamic tools.** `thread/start` (`makeWorkRepo("03d")`) with:

  ```ts
  dynamicTools: [
    {
      type: "function",
      name: "show_file",
      description: "Shows a file from the working directory to the user.",
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
        additionalProperties: false,
      },
    },
  ];
  ```

  `item/tool/call` handler: keep the parameters, answer `{ contentItems: [{ type: "inputText", text: "File shown: " + arguments.path }], success: true }`. Turn: "Create note.md containing a title, then show it to me with the show_file tool." Checks: `dynamic tool called` (`detail` = parameters received, including `tool` and `arguments`); `dynamicToolCall item` (an `item/started` of type `dynamicToolCall`, otherwise `absent`).

  If `thread/start` refuses `dynamicTools` or if the tool is never called: log the error, and `note` `harness tools` = "to do in milestone 3 with a local MCP server declared in the thread's `config.mcp_servers`". Do not implement it here.

- [ ] **Step 5: sub-agents (observation).** If a notification or an item of type `subAgentActivity` or `collabAgentToolCall` appeared during the scenario, `note` it. Do not trigger anything on purpose.
- [ ] **Step 6: deletion.** `thread/delete` on the thread of step 4. Checks: `thread deleted` (the request succeeds); `thread/deleted notification` (otherwise `absent`); `no more files` (no file under `CODEX_HOME/sessions/` whose name or content contains the `threadId`); `resume refused` (`thread/resume` rejects).
- [ ] **Step 7: run.** Run: `node scenarios/03-control.ts`. Expected: `results/03.json` exists.
- [ ] **Step 8: commit** the scenario, `transcripts/03.jsonl` and `results/03.json`. Message: `feat: prototype scenario 3, quotas, interruption, parallelism, tools, deletion`.

### Task 6: scenario 4 "ChatGPT session renewal"

**Files:**

- Create: `spikes/codex-app-server/scenarios/04-session.ts`

**Interfaces:**

- Consumes: `startClient`, `Checks`, `CODEX_HOME`.

This scenario runs **last**: it renews the session, which may invalidate any older copy of `auth.json`.

- [ ] **Step 1: fingerprint before.** Read `CODEX_HOME/auth.json` in the scenario, **without ever displaying it or writing it anywhere else**. Derive a fingerprint from it: `last_refresh` if it exists, the file's modification date, the list of top-level keys, and for each string in `tokens` the first 8 characters of its SHA-256.
- [ ] **Step 2: forced renewal.** `startClient("04")`; record any `account/updated` notification and any `account/chatgptAuthTokens/refresh` request; `account/read { refreshToken: true }` (`note` = the response, redacted by `redact`); then a short turn in `makeWorkRepo("04")`: "Answer ok."
- [ ] **Step 3: fingerprint after**, computed as in step 1. Checks:
  - `ChatGPT account`: `account.type === "chatgpt"`;
  - `app-server renews by itself`: `last_refresh` has moved forward, or the access token's fingerprint has changed;
  - `file rewritten in place`: `auth.json` is at the same path, still valid JSON with the same top-level keys, and the turn is `completed`;
  - `no token request to the client`: no `account/chatgptAuthTokens/refresh` received;
  - `note` `fingerprints` = before and after (fingerprints only).
- [ ] **Step 4: is the old copy still valid?** This is what happens when an agent loses its disk and imports again a Secret older than the last renewal.
  - In step 1, **before** `startClient("04")`, copy `auth.json` as is to `SPIKE_DIR/.codex-home-old/auth.json`, without displaying it. Git already ignores it, through the `.codex-home*/` pattern.
  - Here, **after** step 3 and once the client is closed: `startClient("04", { codexHome: <that folder> })`, then `account/read { refreshToken: true }`.
  - Check `old copy refused after renewal`:
    - the request fails or returns no account: `ok`;
    - it succeeds: `ko`, with the `note` "old copies stay valid, the spec can be relaxed";
    - `detail` = the error, passed through `redact`.
  - Warning: if the old copy is accepted, this renewal may in turn make `.codex-home/` stale. That is why this step comes last. Warn the user that they may have to log in again as in task 1.
  - Delete `.codex-home-old/` at the end.
- [ ] **Step 5: run.** Run: `node scenarios/04-session.ts`. Expected: `results/04.json` exists.
- [ ] **Step 6: commit** the scenario, `transcripts/04.jsonl` and `results/04.json`. Message: `feat: prototype scenario 4, ChatGPT session renewal`.

### Task 7: report and decision

**Files:**

- Create: `spikes/codex-app-server/RESULTS.md`
- Modify, if it is in the repository: Shepod's spec (§ 4 "The agent and `AgentDriver`" and § 5 "Codex's ChatGPT session")

- [ ] **Step 1: check that no secret leaks.**

  Run:

  ```bash
  grep -rnE 'eyJ[A-Za-z0-9_-]{10,}|"(access|refresh|id)_token": *"[^[]|"email": *"[^[]' spikes/codex-app-server/transcripts spikes/codex-app-server/results
  ```

  Expected: no lines. Otherwise: fix `redact`, rerun the affected scenarios, and **rewrite the history** of the offending commits before any push (warn the user).

- [ ] **Step 2: write `RESULTS.md`** following this template:

  ```markdown
  # codex app-server prototype: results

  Codex 0.177.4 · <date> · ChatGPT account <plan type>

  ## Decision

  <app-server | Codex SDK>, because <one sentence that applies the decision rule>.

  ## Verdicts

  | Question | Check | Verdict | Evidence |
  | 1. Full turn | turn completed | ok | transcripts/01.jsonl, results/01.json |
  | … one line per check of the four scenarios … |

  ## Mapping to Shepod's events

  | Shepod event | app-server source |
  | streamed text | item/agentMessage/delta |
  | command | item/started|completed of type commandExecution, item/commandExecution/outputDelta |
  | file changed | fileChange |
  | harness tool | dynamicToolCall + item/tool/call (or mcpToolCall) |
  | question | item/tool/requestUserInput (or ask_user tool) |
  | usage | thread/tokenUsage/updated |
  | quotas | account/rateLimits/read + account/rateLimits/updated |
  | sub-agents | subAgentActivity, collabAgentToolCall (if observed) |
  | error | error, turn.status failed |
  | end of turn | turn/completed |

  ## Consequences for AgentDriver

  - Observed capabilities: native questions, quotas, sub-agents, deletion, interruption, parallel threads.
  - SDK requests to handle: <list and shape>.
  - Lost session: <error code and message from thread/resume>.
  - ChatGPT session: <who renews, where, precautions>.

  ## Surprises and limits

  <experimental features needed, unexpected behaviors, risks of the pinned version>
  ```

  Fill in the decision **by applying the rule** of "What the prototype must decide", without reinterpreting it. If a blocking check is `absent` rather than `ko`, say so and count it as not `ok`.

- [ ] **Step 3: carry the decision over to the spec,** if it is in the repository. § 4: replace "If it succeeds… If it fails…" with the choice made and a link to `RESULTS.md`. § 5: keep only the Codex paragraph that matches the choice. Otherwise, state at the top of `RESULTS.md` that the spec still needs updating.
- [ ] **Step 4: commit.**

  ```bash
  git add spikes/codex-app-server/RESULTS.md docs
  git commit -m "docs: codex app-server prototype results and Codex driver choice"
  ```

---

## After this milestone

Milestone 2 (the end-to-end foundation: core, agent with the Claude driver, front) starts from the shape of `AgentDriver` described in `RESULTS.md`. The transcripts in `spikes/codex-app-server/transcripts/` serve as the basis for the Codex driver's conformance tests in milestone 3: they replay real recorded exchanges instead of simulating the SDK by hand.
