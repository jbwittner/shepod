# First conversation implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Write to an agent from the front end and read Claude's answer as it streams, with stop, reload and clear failures.

**Architecture:** The core stores conversations, turns and numbered events in Postgres, gives turns to agents over the existing WebSocket, and streams stored events to browsers over SSE. The agent runs each turn through an `AgentDriver`; the Claude driver translates the SDK's messages. The front end folds the events into turns.

**Tech Stack:** `@anthropic-ai/claude-agent-sdk`, TypeORM migrations, SSE written on Express' response, `svelte-streamdown`; everything else already in the repository.

**Spec:** [docs/specs/2026-12-21-first-conversation-design.md](../specs/2026-12-21-first-conversation-design.md)

## Global Constraints

- The coding rules of `AGENTS.md` apply to every line: test first and seen failing, one test file per method, one `return` at the end, explicit types, a comment of at most two lines on every function, no magic values.
- `pnpm check` passes at every commit. One branch (`feat/first-conversation`), one commit per task, one pull request.
- No test and no CI job calls Claude. No agent logs in to Claude: the owner runs `claude setup-token`.
- The Claude token never appears in a log, an error, a recording, a commit or the core.
- Versions go in the catalog, at least one day old: no new `minimumReleaseAgeExclude` entry.
- Bounds: message 20,000; event text 16,000; tool summary 200; tool name 128; failure message 2,000; title 80; list 500; missing items as in `status.ts`.
- Delays: text batch 100 ms; SSE keepalive 15 s; forced stop 5 s; retry of a failed "turn failed" write 5 s. SSE backlog 1 MiB.
- Front-end labels are in English.

## Review Focus

1. **The browser reconnects in the middle of an answer:** nothing lost, nothing twice. Tests in Tasks 5 and 8.
2. **The same agent instance reconnects during a turn:** the turn fails although the registry never saw the agent offline. Test in Task 4.
3. **Stop is clicked just as the turn ends:** 202, one final event, and the next message is not stopped by mistake. Tests in Tasks 3 and 6.
4. **Postgres goes down during a turn:** the turn ends as failed once Postgres is back, and API calls answer 503 meanwhile. Test in Task 3.
5. **The answer holds raw HTML or a remote image:** shown as text or blocked. Checked in Task 8.

---

### Task 1: Record real exchanges with the Claude SDK

**Files:**

- Create: `spikes/claude-sdk/package.json`, `spikes/claude-sdk/record.ts`, `spikes/claude-sdk/README.md`, `packages/agent/test/recordings/*.jsonl`
- Modify: `pnpm-workspace.yaml` (catalog: the SDK and its peers `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`)

**Interfaces:**

- Produces: `text.jsonl`, `tool.jsonl`, `stopped.jsonl`, `resumed.jsonl`, `invalid-token.jsonl`, one SDK message per line; and `README.md` answering the questions below.

- [ ] **Step 1:** Write `record.ts`. It reads the token from `SHEPOD_CLAUDE_OAUTH_TOKEN` and exits if it is missing (except for `invalid-token`), uses a temporary `CLAUDE_CONFIG_DIR` and folder, and calls `query()` with the options of Task 7. It passes every line through `redact()`, which replaces the token, e-mail addresses, home paths, and account or organization ids. It runs in a `node:24-trixie-slim` container, as `node`.
- [ ] **Step 2:** Run `invalid-token` with the token `invalid`, which needs no account. Expected: a file whose last message is an error, and no secret in it.
- [ ] **Step 3 (owner):** Ask the owner to run `claude setup-token`, then the documented command. Scenarios: `text` ("Answer with a short Markdown list"); `tool` ("Run `echo hello`, then say done"); `stopped` (interrupt during `sleep 30`); `resumed` (a second message in the session of `text`). Tasks 2 to 6 do not wait for this step.
- [ ] **Step 4:** Read the recordings and answer in `README.md`: which messages follow `interrupt()` and `abort()`; whether a session stopped in its first turn can be resumed; whether `getSessionInfo(id, { dir })` is undefined exactly when `sessionId: id` is accepted; whether the SDK throws after an error result. If an answer contradicts the design, stop and tell the owner.
- [ ] **Step 5:** Check that `grep -rE "sk-ant|@[a-z]+\.[a-z]+" packages/agent/test/recordings` finds nothing, then commit: `test: record exchanges with the Claude SDK`.

### Task 2: Contracts

**Files:**

- Create: `packages/common/src/agent-protocol/turns.ts`, `packages/common/src/front-api/conversations.ts`
- Modify: `agent-protocol/{hello,message-type,version}.ts`, `front-api/{agents,paths}.ts`, `http-status.ts` (`created` 201, `accepted` 202, `conflict` 409), `index.ts`
- Test: `packages/common/test/agent-protocol/turns/*.test.ts`, `test/front-api/conversations/*.test.ts`, existing tests of `hello` and `version`

**Interfaces:**

- Produces, agent protocol (`PROTOCOL_VERSION = 2`, `TURNS_PROTOCOL_VERSION = 2`):

```ts
HelloSchema: { …, missing?: string[] }
MessageType: { …, turnStart: "turn_start", turnStop: "turn_stop", turnEvent: "turn_event" }
TurnStart: { type; conversationId: uuid; turnId: uuid; text: string; hasHistory: boolean }
TurnStop: { type; turnId: uuid }
TurnEvent: { type; turnId: uuid; event: AgentEvent }
CoreMessageSchema = discriminated union of Welcome | TurnStart | TurnStop
AgentEvent (discriminated by `kind`, values in AgentEventKind):
  text_delta { text } | tool_started { toolUseId; name; summary } | tool_finished { toolUseId; isError }
  | context_lost | completed | stopped | failed { message }
isFinalEvent(event: AgentEvent): boolean   // completed, stopped, failed
```

- Produces, front API:

```ts
AgentSummary: { …, missing?: string[] }
ConversationState = { idle, running }
Conversation: { id: uuid; agent; title; state; createdAt; updatedAt }
ConversationList: { conversations: Conversation[] }
NewConversationRequest: { agent; text }     NewTurnRequest: { text }     StopTurnRequest: { turnId: uuid }
ConversationEvent: { number: positive int; at: ISO date; turnId: uuid } & (discriminated by `kind`)
  user_message { text } | text { text } | tool_started { … } | tool_finished { … }
  | context_lost | turn_started | turn_completed | turn_stopped | turn_failed { message }
ApiErrorCode = { agent_offline, agent_not_ready, agent_needs_update }   ApiError: { code; message }
CorePath.conversations = "/api/conversations"; ConversationPath.{conversation,turns,stop,events}(id): string
```

- [ ] **Step 1:** Write the failing tests: a valid value of each schema passes; text of 20,000 passes and 20,001 fails; blank text fails; a conversation id `../x` fails; an extra key fails; a version 1 `hello` without `missing` passes; `isSupportedProtocolVersion(1)` is true and `(3)` false; `isFinalEvent` for all seven kinds.
- [ ] **Step 2:** Run `pnpm --filter @jbwittner/shepod-common test`. Expected: FAIL, missing exports.
- [ ] **Step 3:** Write the schemas, run again. Expected: PASS.
- [ ] **Step 4:** Commit: `feat: describe conversations and turns in the contracts`.

### Task 3: Store, migration and conversation rules in the core

**Files:**

- Create in `packages/core/src/conversations/`: `conversation-store.ts`, `conversations.service.ts`, `event-stream.ts`, `text-batcher.ts`
- Create in `packages/core/src/database/`: `entities.ts`, `migrations/1-create-conversations.ts`, `typeorm-conversation-store.ts`
- Modify: `database/database.module.ts` (entities and migrations as classes, `migrationsRun: true`), `database/database-connector.ts`, `core.module.ts` (option `conversationStore?`, like `databaseHealth?`), `test/helpers.ts` (`InMemoryConversationStore`)
- Test: `test/conversations/**`, `test/database/typeorm-conversation-store/*.test.ts` (real Postgres)

**Interfaces:**

- Produces:

```ts
abstract class ConversationStore {
  create(input: { id; agent; title; turnId; text }): Promise<{ conversation: Conversation; event: ConversationEvent }>;
  list(): Promise<Conversation[]>;
  find(id: string): Promise<Conversation | undefined>;
  addTurn(conversationId: string, turnId: string, text: string): Promise<ConversationEvent>;
  /** Marks the oldest queued turn running; undefined when one runs already or none waits. */
  startNextTurn(conversationId: string): Promise<{ turnId; text; hasHistory; event } | undefined>;
  /** Stores an event; a final one also ends its turn. Undefined when the turn is not running. */
  append(conversationId: string, turnId: string, event: AgentEvent): Promise<ConversationEvent | undefined>;
  /** Fails the queued and running turns of one conversation, or of all of them. */
  failUnfinished(message: string, conversationId?: string): Promise<ConversationEvent[]>;
  eventsAfter(conversationId: string, number: number, limit: number): Promise<ConversationEvent[]>;
}
class StoreUnavailableError extends Error   // carries the Postgres code only
interface TurnGateway {
  /** Why this agent cannot take a turn, or undefined when it can. */
  refusal(agent: string): ApiError | undefined;
  /** Gives the turn to the agent's connection; onEvent and onLost are bound to that connection. */
  start(agent: string, turn: TurnStart, listener: { onEvent(event: AgentEvent): void; onLost(): void }): boolean;
  stop(agent: string, turnId: string): void;
}
class ConversationsService {
  create(agent: string, text: string): Promise<Conversation>;
  addTurn(id: string, text: string): Promise<void>;
  stop(id: string, turnId: string): Promise<void>;   // ignored when that turn is not the running one
  list(): Promise<Conversation[]>;  find(id: string): Promise<Conversation | undefined>;
}
class EventStream { publish(conversationId, event): void; subscribe(conversationId, listener): () => void; close(): void }
```

- `hasHistory` is true when an earlier turn of the conversation completed. Numbers come from `UPDATE conversations SET last_event_number = last_event_number + 1 … RETURNING`, in the same transaction as the insert.

- [ ] **Step 1:** Write the failing tests of `TypeormConversationStore`: numbers 1, 2, 3 without gaps under 20 concurrent `append`; two concurrent `startNextTurn` start one turn; `append` after a final event returns undefined; `failUnfinished` leaves completed turns alone; `hasHistory`; data still there after a new connection; every method throws `StoreUnavailableError` before the connection.
- [ ] **Step 2:** See them fail, write the entities, the migration and the store, see them pass.
- [ ] **Step 3:** Write the failing tests of the service, with the in-memory store and a fake gateway: a second message waits and starts when the first turn ends; two conversations run in parallel; text is stored in one event per 100 ms, and before a following `tool_started`; `onLost` fails the running and the waiting turns with "The agent disconnected, turn lost."; `stop` without a running turn does nothing; a stop that arrives after the final event does not reach the next turn; when `append` throws, the gateway receives `stop` and the failure is stored after a 5 s retry; an event is published only after it is stored.
- [ ] **Step 4:** See them fail, write the service, with one promise chain per conversation, see them pass.
- [ ] **Step 5:** Test, then write, the connector's recovery: right after `initialize()`, and before the store accepts calls, `failUnfinished("The core restarted, turn lost.")`.
- [ ] **Step 6:** Run `pnpm check`, then commit: `feat: store conversations and run their turns in order`.

### Task 4: Turns over the agents' WebSocket, core side

**Files:**

- Create: `packages/core/src/agents/agent-turns.ts` (implements `TurnGateway`)
- Modify: `agents/registry.ts` (`AgentConnection` gains `missing: string[]` and `send(message: TurnStart | TurnStop): void`; `find(agent): AgentConnection | undefined`; `list()` gives `missing`), `agents/agent-socket.ts` (`createAgentServer(registry, turns)`)
- Test: `test/agents/agent-turns/*.test.ts`, `test/agents/agent-socket/createAgentServer.test.ts`, `test/agents/registry/*.test.ts`

**Interfaces:**

- Consumes: `TurnGateway`, the contracts.
- Produces: `class AgentTurns implements TurnGateway` with `receive(connection: AgentConnection, event: TurnEvent): void` and `lose(connection: AgentConnection): void`.

- [ ] **Step 1:** Write the failing tests: `refusal` gives `agent_offline`, `agent_needs_update` (version 1) and `agent_not_ready` (its message names the missing items); an event from another connection than the turn's is dropped; an invalid message is logged without its content and does not close the connection; **the same instance reconnecting calls `onLost` for the turns of its old connection**; a closed socket calls `onLost` once per turn.
- [ ] **Step 2:** See them fail; implement, with `lose` called from the socket's `close` event and not from `registry.release`; see them pass.
- [ ] **Step 3:** Commit: `feat: give turns to the agents over their WebSocket`.

### Task 5: Conversation routes and SSE stream

**Files:**

- Create: `packages/core/src/api/conversations.controller.ts`, `api/conversation-events.controller.ts`, `api/store-unavailable.filter.ts`
- Modify: `core.module.ts` (before `ApiNotFoundController`), `docs/configuration.md` (endpoints)
- Test: `test/app/{get-api-conversations,post-api-conversations,get-api-conversation,post-api-conversation-turns,post-api-conversation-stop,get-api-conversation-events}.test.ts`

**Interfaces:**

- Consumes: `ConversationsService`, `ConversationStore.eventsAfter`, `EventStream`.
- Produces: the routes of the spec. SSE frame: `id: <number>`, `data: <ConversationEvent as JSON>`; keepalive `: keepalive`. Headers `cache-control: no-store`, `x-accel-buffering: no`.

- [ ] **Step 1:** Write the failing tests: every status of the spec's table, 401 without a session and 403 for a foreign `Origin` included; a refused message stores nothing; `Last-Event-ID: 3` starts at 4; an invalid `Last-Event-ID` starts at 1; **events published during the replay arrive once and in order**; more than 500 past events all arrive; `app.close()` with an open stream ends within 1 s; a closed browser is unsubscribed.
- [ ] **Step 2:** See them fail; write the controllers. The stream subscribes, replays in pages of 500, then sends the buffered events with a greater number; it ends the response when `writableLength` passes 1 MiB. See them pass.
- [ ] **Step 3:** Commit: `feat: serve conversations and their event stream`.

### Task 6: Turn runner in the agent

**Files:**

- Create: `packages/agent/src/turns/agent-driver.ts`, `src/turns/turn-runner.ts`
- Modify: `src/core-connection/connection.ts` (options `onMessage(message: TurnStart | TurnStop): void`, `onLost(): void`; method `send(message: TurnEvent): void`), `core-connection/hello.ts` (`missing`), `test/helpers.ts` (fake driver; the fake core can send messages)
- Test: `test/turns/turn-runner/{start,stop,stopAll}.test.ts`, `test/core-connection/connection/*.test.ts`

**Interfaces:**

- Produces:

```ts
type DriverTurn = { conversationId: string; text: string; hasHistory: boolean; folder: string };
interface AgentDriver {
  runTurn(turn: DriverTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
}
class TurnRunner {
  constructor(options: {
    driver: AgentDriver;
    home: string;
    missing: () => string[];
    send: (event: TurnEvent) => void;
  });
  start(turn: TurnStart): void;
  stop(turnId: string): void;
  stopAll(): void;
}
```

- [ ] **Step 1:** Write the failing tests: the folder `<home>/sessions/<id>` exists when the driver starts; events come in order and end with one final event, also when the driver gives two, none, or throws; a driver that throws after a stop gives `stopped`; text over 16,000 is split without breaking a surrogate pair; a missing requirement gives `failed` naming the variable; a turn id already running is ignored; `stop` for an unknown or finished turn does nothing; losing the connection aborts every turn and sends nothing more.
- [ ] **Step 2:** See them fail, implement, see them pass.
- [ ] **Step 3:** Commit: `feat: run turns in the agent through a driver`.

### Task 7: Claude driver

**Files:**

- Create: `packages/agent/src/drivers/claude.ts`, `src/drivers/claude-messages.ts`
- Modify: `config/secrets.ts` (`claudeToken: "SHEPOD_CLAUDE_OAUTH_TOKEN"`, `readClaudeToken(env): string | undefined`), `config/requirements.ts`, `main.ts`, `package.json`, `dev.env.example`, `docs/configuration.md`
- Test: `test/drivers/claude-messages/translate.test.ts`, `test/drivers/claude/runTurn.test.ts`, `test/config/**`

**Interfaces:**

- Consumes: the recordings of Task 1, `AgentDriver`.
- Produces: `class ClaudeDriver implements AgentDriver`, `constructor(options: { token: string; environment: NodeJS.ProcessEnv; sdk: Pick<typeof import("@anthropic-ai/claude-agent-sdk"), "query" | "getSessionInfo"> })`; `translate(message: SDKMessage): AgentEvent[]`.

- [ ] **Step 1:** Write the failing tests of `translate` on each recording. The text equals the recorded answer exactly once. `tool.jsonl` gives `tool_started` with `name: "Bash"` and `summary: "echo hello"`, then `tool_finished`. A result that is `success` with `is_error: true` gives `failed`. A message with a `parent_tool_use_id` gives nothing. `invalid-token.jsonl` gives a `failed` that names `SHEPOD_CLAUDE_OAUTH_TOKEN`.
- [ ] **Step 2:** Write the failing tests of `runTurn` with a fake `sdk` that replays recordings. Options passed: `permissionMode: "bypassPermissions"`, `allowDangerouslySkipPermissions: true`, `settingSources: ["project"]`, `systemPrompt: { type: "preset", preset: "claude_code" }`, `disallowedTools: ["AskUserQuestion"]`, `includePartialMessages: true`, `cwd`. `env` holds `CLAUDE_CODE_OAUTH_TOKEN` and `PATH`, but neither `ANTHROPIC_API_KEY` nor `ANTHROPIC_AUTH_TOKEN`. An existing session gives `resume`, a missing one `sessionId`, both with the conversation's id. `hasHistory` with a missing session gives `context_lost` first. An aborted signal calls `interrupt()`, then aborts after 5 s (fake timers), and gives `stopped`.
- [ ] **Step 3:** See them fail; implement, with a streaming prompt that stays open until the result, which `interrupt()` needs; see them pass.
- [ ] **Step 4:** Wire `main.ts`: read the token, delete it from `process.env`, build the driver and the runner. In `dev.env.example`, describe the variable in a comment, without a value, and warn that Claude then acts on this machine without asking.
- [ ] **Step 5:** Commit: `feat: answer turns with the Claude SDK`.

### Task 8: Front end

**Files:**

- Create in `packages/front/src/lib/`: `conversations.ts`, `conversation-view.ts`, `conversation-stream.ts`, `components/{AppHeader,Sidebar,AgentCard,MessageInput,TurnView,AgentMarkdown}.svelte`
- Create: `src/routes/(app)/+layout.svelte`, `(app)/+page.svelte` (replaces `routes/+page.svelte`), `(app)/conversations/[id]/+page.svelte`
- Modify: `lib/agent-label.ts` (not ready, needs updating), `package.json` (`svelte-streamdown`)
- Test: `packages/front/test/{conversations,conversation-view,conversation-stream,agent-label}/*.test.ts`

**Interfaces:**

- Produces:

```ts
startConversation(agent: string, text: string, fetcher: Fetcher): Promise<SendResult<Conversation>>;
sendMessage(id: string, text: string, fetcher: Fetcher): Promise<SendResult<undefined>>;
type SendResult<T> = { ok: true; value: T } | { ok: false; message: string };
stopTurn(id, turnId, fetcher): Promise<boolean>;  readConversations(fetcher): Promise<Conversation[] | undefined>;
type TurnBlock = { kind: "text"; text } | { kind: "tool"; toolUseId; name; summary; state: "running" | "done" | "failed" } | { kind: "context_lost" };
type TurnView = { turnId; message: string; state: "waiting" | "running" | "completed" | "stopped" | "failed"; error?: string; blocks: TurnBlock[] };
type ConversationView = { lastNumber: number; turns: TurnView[] };
applyEvent(view: ConversationView, event: ConversationEvent): ConversationView;
openStream(id: string, options: { createSource; onEvent; onSignedOut; fetcher }): () => void;
```

- [ ] **Step 1:** Write the failing tests: consecutive texts join in one block; **an event numbered at or below `lastNumber` changes nothing**; a message sent during a turn becomes a separate "waiting" turn while text still goes to the first one; a tool still running when its turn ends is shown as failed; each refusal gives its message; a stream closed by the browser reads the session, then either calls `onSignedOut` or reopens after 3 s.
- [ ] **Step 2:** See them fail, write the three libraries, see them pass.
- [ ] **Step 3:** Write the components after the design's "V6-E2" and "Nouvelle" screens, with the existing color tokens. Enter sends, Shift+Enter adds a line. The text stays in the input when sending fails. The page follows the answer only while it is scrolled to the bottom. `AgentMarkdown` uses `renderHtml={false}`, `allowedImagePrefixes={[]}`, `allowedLinkPrefixes={["https://", "http://", "mailto:"]}`.
- [ ] **Step 4:** With a core fed by a fake agent, check in the browser: dark and light themes, a 390 px wide screen, keyboard only. Then check an answer that holds `<img src=x onerror=alert(1)>`, `![](https://example.com/x.png)` and a `javascript:` link: no script runs, no request leaves, and links open in a new tab with `noopener`.
- [ ] **Step 5:** Commit: `feat: write to an agent and follow its answer`.

### Task 9: Compose, documentation and the real run

**Files:**

- Modify: `deploy/compose/compose.yaml` (`SHEPOD_CLAUDE_OAUTH_TOKEN: ${SHEPOD_CLAUDE_OAUTH_TOKEN:-}`), `deploy/compose/init-secrets.sh` (says that this token is to be added by hand, never generates it), `docs/{installation,development,configuration,architecture}.md`, `docs/specs/2026-12-18-v1-scope-design.md` (the amendments the design lists), `AGENTS.md` (new folders)

- [ ] **Step 1:** Build the images. Check that Claude Code's binary is in the agent's image (`pnpm deploy --prod` keeps optional dependencies), and note the image's size.
- [ ] **Step 2:** Start Compose without the token. Expected: the core is healthy, and the agent shows "not ready" with `SHEPOD_CLAUDE_OAUTH_TOKEN`.
- [ ] **Step 3 (owner):** Ask the owner to put the token in `deploy/compose/.env`.
- [ ] **Step 4:** Run the spec's list: stream, tool, stop then a new message, reload during an answer, `docker kill` of the agent during a turn, restart of the core during a turn, Postgres stopped during a turn, agent's volume deleted then a new message ("Context lost"). Note each result for the pull request.
- [ ] **Step 5:** Search the logs of the three containers for the token without printing it (`grep -cF`). Expected: 0.
- [ ] **Step 6:** Run `pnpm check`, then commit: `docs: explain how to talk to an agent`.
