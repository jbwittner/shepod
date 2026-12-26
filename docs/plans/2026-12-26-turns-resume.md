# Turns that survive a lost connection: implementation plan

**Goal:** a turn goes on through a restart of the core or a cut of less than 15 minutes, without a hole nor a double.

**Spec:** [2026-12-26-turns-resume-design.md](../specs/2026-12-26-turns-resume-design.md), approved by the owner on December 26, 2026. Read both.

**Architecture:** the agent numbers its events and keeps them in a `TurnOutbox` until the core acknowledges them. The core stores each number with its event, follows its turns in `AgentTurns` whatever the connection, and rebuilds them at its start.

## Global constraints

- The rules of `AGENTS.md`: a failing test first, one test file per method, one `return`, comments of two lines at most, no magic value.
- The core and the agent must both be ready before a commit passes `pnpm check`: contract, agent and core may land in one commit.
- 15 minutes, 500 events, 16 MiB, 1,000 turns: the values of the spec.

## What the plan settles, which the design left open

1. **An agent that gave its turns up never runs them again.** It remembers their ids; a `turn_start` that names one is answered with a `failed` event.
2. **A `turn_start` is sent three times at most,** and only while nothing was received of the turn. Otherwise an agent that always refuses it would loop for ever.
3. **`abandon` also acknowledges what was received.** Otherwise the final event of a turn whose 500 places are taken would wait for ever.
4. **A close with 1001 loses the turns only with the agent's own reason** (`AGENT_SHUTDOWN_REASON`): a proxy that restarts may close with 1001 too.
5. **An agent with more than 1,000 turns names the newest ones.** A `welcome` settles only the turns that were named, so the others are neither lost nor run twice. This replaces "closes the oldest ones as failed".

## Task 1: the contract (`packages/common`)

Files: `message-type.ts`, `turns.ts`, `hello.ts`, `core-messages.ts`, `version.ts`, `index.ts`, `contracts/agent-protocol.v6.schema.json`.

- `MessageType.turnAck = "turn_ack"`; `TurnEventSchema.sequence`, an integer from 1; `TurnAckSchema { type, turnId, sequence }`, in `CoreMessageSchema`.
- `RESUMED_TURNS_MAX = 1000`; `HelloSchema.turns?: uuid[]`; `WelcomeSchema.turns?: { turnId, sequence }[]`, where `sequence` may be 0; type `WelcomedTurn`.
- `TURNS_RESUME_TIMEOUT_MS = 900_000`; `AGENT_SHUTDOWN_REASON = "agent shutting down"`; both versions at 6.

Tests: `TurnEventSchema` refuses a missing sequence and 0; `TurnAckSchema`; `HelloSchema` and `WelcomeSchema` take both lists, their absence, and refuse 1,001 turns; the committed contract.

## Task 2: the agent

- `turns/turn-outbox.ts`: `class TurnOutbox { constructor({ send(event: TurnEvent): boolean; stopTurn(turnId): void; onGiveUp(): void }); open(turnId): boolean; add(report: TurnReport): void; acknowledge(ack: TurnAck): void; turnsToName(): string[]; resume(turns: WelcomedTurn[]): boolean; lose(): void }`, with `TurnReport = Omit<TurnEvent, "sequence">`.
- `TurnRunner` sends a `TurnReport`. `CoreConnection` gets `turns(): string[]` and `onWelcome(turns): boolean`, passes `turn_ack` to `onMessage`, and gets `abortOpening()`. `main.ts` wires them.

Tests, by method: numbers from 1 and in order; 500 at most in flight, then more at each acknowledgement; past 16 MiB, `failed` is the last event and the turn is stopped once; `resume` sends again after the core's number, stops and forgets a turn that was named and left out, leaves a turn that was not named, answers false for an unknown one; `lose` stops nothing, gives up after 15 minutes, and a resumption cancels it; `open` refuses a turn twice, and fails one that was given up.

## Task 3: the core's storage

- Migration 4 `AddTurnResumption1798243200000`: `turns.last_sequence integer NOT NULL DEFAULT 0`, `turns.stop_requested boolean NOT NULL DEFAULT false`.
- `ConversationStore`: `append(conversationId, turnId, event, sequence?)`; `requestStop(conversationId, turnId)`; `nextQueuedTurn(conversationId): Promise<QueuedTurn | undefined>`, undefined while one runs; `onOpen(listener: (unfinished: UnfinishedConversation[]) => void)`, called in the same tick as the store opens, so that nobody writes in between.
- `UnfinishedConversation { id, agent, lastNumber, running?: { turnId, lastSequence, isStopRequested, question? } }`.
- The open question is searched with `LIKE` on the text of the event: `->>` fails on an event that holds a NUL character.

## Task 4: the core's turns

- `TextBatcher(onText: (text, sequence) => void)`, `add(text, sequence)`: whole pieces only, as the spec says.
- `TurnListener { onEvent(event, sequence); onLost(message) }`.
- `TurnGateway`: `start(…): void`, `follow(agent, turn, listener)`, `open()`, `stop(…): boolean` (whether it was sent), `acknowledge(turnId, sequence)`, `waitReason(agent, model?): string | undefined`, `onChange(listener: (agent) => void)`; `answer` and `abandon` stay.
- `AgentTurns` adds `resumable(agent, named)`, `attach(agent, connection, named)`, `disconnect(agent, connection, hasStopped)`, `whenOpen(work)`, `notifyChange(agent)`, `onModuleDestroy()`; it replaces `lose`.
- `ConfigurationService.isRead`.
- `ConversationsService`: rebuilds the turns from `onOpen`, keeps the waiting messages while `waitReason` answers, fails them after 15 minutes, stores the stops, and does nothing more once closed.
- `agent-socket.ts` answers a `hello` once the turns are open.

## Task 5: end to end

`test/app/resume-turns.test.ts`, with a real Postgres, real WebSockets and a fake agent that keeps its events: the cases of "How it is proven" in the spec.

## Task 6: the documents, then every check

The documents that the spec lists, `pnpm check`, then `check:codex`, `check:questions` and `check:read-only`, and a review by a fresh agent.

## Review focus

- An agent whose 15 minutes end just before the core's: the turn must fail, never run again.
- A turn abandoned while 500 events are in flight: the agent must still be able to forget it.
- An event that holds a NUL character in a turn that is rebuilt: the core must still start.
- A shutdown of the core during a write that is tried again: the agent must receive no stop.
- A `turn_start` that the agent refuses each time: the turn must fail, not loop.
