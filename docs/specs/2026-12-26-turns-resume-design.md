# Turns that survive a lost connection

December 26, 2026 · design · the approach was chosen by the owner (decision DEC-1 of the [review](../reviews/2026-12-25-project-review.md)), who approved this design on the same day. What the implementation made more precise is in [its last section](#made-more-precise-by-the-implementation).

## Intent

Updating or restarting the core, or a short network cut, must no longer cost the user the work in progress. Today, a WebSocket that closes makes the agent stop its turns and the core fail them, with the messages that wait; a start of the core fails every unfinished turn. The [V1 design](2026-12-18-v1-scope-design.md) calls this an anti-goal, and plans sequence numbers and resending.

## Goals

- **The core restarts, is updated or crashes:** the agent goes on. Once it is connected again, the user sees the rest of the answer, without a hole nor a double.
- **The connection is cut for less than 15 minutes:** the same.
- **The messages that wait stay in the queue,** and start in their order.
- **A question stays open,** and can be answered once the agent is back.
- **Past 15 minutes,** both sides give up: the core fails the turn and those that wait, the agent stops its work.

## Non-goals

- **A restart of the agent still loses its turns:** Claude Code or Codex dies with its process. The core knows it as soon as the agent is back, and says so.
- **A message is never run again by itself:** its commands may already have changed something.
- **No new message for an agent that is offline:** it is refused, as today.
- **Two cores on one database** (ROB-11) and a `turn_start` that the agent cannot read (ROB-12) keep their own corrections.
- **Postgres down for more than 30 seconds,** or a write that it may or may not have committed, still fails the turn, as today.

## Anti-goals

- An answer with a hole, a repeated piece of text, or a tool shown twice.
- A turn shown as running that nobody runs.
- An agent that works for a core that has given the turn up.

## Approaches

| Approach                                          | For                                              | Against                                                            |
| ------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| **Number, keep and resend** (chosen by the owner) | covers updates, crashes and cuts, for long turns | new contract version, a migration, both modules                    |
| Let the turns end before the core stops           | small                                            | no help for a crash or a cut; an update waits for the longest turn |
| Send the message again after the restart          | small                                            | runs commands twice: ruled out                                     |

## Design

### What the user sees

- **During the cut,** the conversation stays "running", and the agent is "offline" in the sidebar, as today.
- **Stop** is stored with the turn, and sent again at each connection until the turn ends. It therefore survives a cut and a restart of the core.
- **An answer to a question** during the cut is refused with "The agent is offline.", and the question stays open. The agent's waiting time goes on meanwhile.
- **When the turn is lost,** one of two messages: "The agent restarted, turn lost." or "The agent did not come back within 15 minutes, turn lost.". The messages that wait fail with it, as today: they were often written for its answer.

### The contract, version 6

`PROTOCOL_VERSION` and `TURNS_PROTOCOL_VERSION` both become 6. An agent of version 5 connects, and is shown as "needs updating".

| Message          | Change                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `turn_event`     | gains `sequence`: 1 for the first event of the turn, then one more for each                        |
| `turn_ack` (new) | core → agent, `{ turnId, sequence }`: everything up to this number is stored, or no longer wanted  |
| `hello`          | gains `turns`: the ids of the turns that this agent runs, or whose events are not all acknowledged |
| `welcome`        | gains `turns`: `{ turnId, sequence }` for each turn that the core still follows on this agent      |

**`sequence` has one meaning in `welcome` and in `turn_ack`:** the last event that is settled. The agent forgets what it covers, and sends the rest again after a `welcome`.

**At each connection,** the two lists settle everything:

| In `hello` | Followed by the core | What happens                                                                                                 |
| ---------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| yes        | yes                  | named in `welcome`: it goes on, and the agent sends again what follows `sequence`                            |
| yes        | no                   | left out of `welcome`: the agent stops it and forgets it                                                     |
| no         | yes, same instance   | the agent never received it, since it would still name it: the turn goes back in the queue, and starts again |
| no         | yes, other instance  | lost: "The agent restarted, turn lost."                                                                      |

- **"Same instance"** compares `instanceId` with the one the turn was given to, which the core stores with the turn (`turns.instance_id`), so that it survives a restart of the core.
- **The core follows a turn until its final event is stored,** and not only received.
- **To an agent of version 5,** `welcome` is sent without `turns`, which its strict schema would refuse. Its turns are lost.
- **If `welcome` names a turn that the agent does not have,** the agent closes the connection and connects again, with a new `hello`.

Both lists hold at most 1,000 turns. An agent that has more names the newest ones; a `welcome` settles only the turns that the `hello` named.

### The agent

- **A new class, `TurnOutbox`** (`turns/`), between `TurnRunner` and `CoreConnection`. It numbers each event, keeps it until its `turn_ack`, and sends it when the connection is welcomed.
- **At most 500 events of a turn are sent and not acknowledged;** the next ones wait in the outbox. The core therefore never reaches its own limit of 1,000 waiting writes, even when an agent resends an hour of work.
- **At most 16 MiB wait in the outbox,** all turns together, counted on the JSON sent. The turn that goes past it is stopped, and its final event is `failed`: "The connection to the core was lost for too long, turn stopped." The events kept before it stay: there is no hole.
- **On a lost connection,** nothing stops. A timer of 15 minutes starts, and a welcome cancels it. At its end: `TurnRunner.stopAll()`, the outbox is emptied, and a connection being opened is closed, since its `hello` may already name these turns.
- **A turn leaves the outbox** once its final event is acknowledged.
- **On a shutdown of the agent,** nothing changes: the connection closes with 1001 ("agent shutting down"), then the turns stop.
- **The drivers do not change.**

### The core

**Storage.** A migration adds `turns.last_sequence`, an integer that is 0 by default: the number of the last event of the agent that is stored. `append()` receives this number, writes it in the transaction of the event, and stores nothing when the number is not above the stored one. The same migration adds `turns.stop_requested`, false by default. This is what makes a resend safe: the text and its number are committed together, or not at all.

**What a number means once events are joined.** `TextBatcher` joins the pieces of text of 100 ms into one stored event, which takes the number of its last piece. So a batch holds whole pieces only:

- it is given before a piece that would make it longer than an event, and is never cut in two;
- when its last piece ends with half a character, it waits for the next piece or for `flush()`, whole; after one second, it is given as it is, since the agent may itself wait for an acknowledgement.

**Receiving.** For each turn, the core knows the last number it received:

- the next number: handled as today, then acknowledged once stored;
- a number already received: ignored, since its write is on its way;
- a number that skips some: the connection is closed, and the next `welcome` starts again from what is stored;
- an event of a turn that the core does not follow, such as one it has abandoned: acknowledged at once, so that the agent forgets it.

An acknowledgement goes to the agent's present connection, even when the event came by a former one.

**A connection that closes:**

- with 1001, which an agent sends when it shuts down: its turns are lost at once, as today;
- otherwise, its turns are **detached**: they stay running, without a connection. A timer of 15 minutes starts for the agent; at its end, they are lost.

What was received and not stored yet goes on being written.

**When a waiting message starts.** Today, the core marks it as running, then fails it if the agent cannot take it. It now stays in the queue until all of this is true:

- the agent is connected, with a contract that takes turns;
- the configuration repository, if there is one, was read since the start of the core, or a version of it is stored;
- when a model was chosen for this message, the models of the agent are known: Codex gives its list after the `welcome`.

Once these are known, a wrong configuration or a model that is not offered fails the turn, as today. If the connection closes just before the `turn_start` is sent, the turn goes back in the queue at the next `welcome`. After 15 minutes without all of this, the messages that wait fail, with the reason.

**A start of the core.** `ConversationStore.open()` no longer fails anything. It still takes the lock on `turns` that it takes today, which waits for the last writes of a core that was killed. The service then reads the unfinished turns, and rebuilds for each conversation:

- its running turn, detached, with its `last_sequence`, and its stop if one was asked;
- its open question: the last `question_asked` of the turn without its `question_closed`;
- its queue, which is already in the database.

Then the 15 minutes start for each agent. A conversation that has only messages waiting follows the rule above.

**The core answers a `hello` only once this is read.** While Postgres does not answer, the agent stays "connecting" and shows as offline; no message could be stored anyway. An agent whose connection closes meanwhile tries again, as today.

**A shutdown of the core** starts no turn, fails none and stops none, even when a write is being tried again at that moment: what is not acknowledged comes back.

### Limits, in one place

| Limit                                      | Value      | Where                                  |
| ------------------------------------------ | ---------- | -------------------------------------- |
| wait for the other side                    | 15 minutes | `common`, used by both; not a variable |
| events of a turn sent and not acknowledged | 500        | agent                                  |
| events kept by the agent, all turns        | 16 MiB     | agent                                  |
| turns named in `hello` and `welcome`       | 1,000      | the contract                           |

## The update to this version

The contract changes: the core and the agents are updated together, and the turns in progress at that moment are lost one last time. The migration only adds columns, so an older core still runs on this database; it then fails the unfinished turns at its start, as it does today.

## How it is proven

- **Unit tests first,** one file per method, as `AGENTS.md` asks.
- **Core, with a real Postgres and a real WebSocket:**
  - a core is closed in the middle of a turn and another one starts on the same database: the stored text is exactly the text sent, whether the cut comes before the write, after it, or between the write and its acknowledgement;
  - the same with an open question, with messages that wait, and with a stop asked during the cut;
  - a cut while the final event is being stored, and a `turn_start` sent to a connection that was already dead;
  - a restart with a configuration repository, and with a model chosen for Codex: the messages that wait still start;
  - an agent that comes back with another `instanceId`, one that never comes back, and one of version 5.
- **Agent, with a fake core:** the resend, the window of 500, the 16 MiB, the 15 minutes, a turn that the core gave up, and the 15 minutes that end between `hello` and `welcome`.
- **`check:codex`, `check:questions` and `check:read-only`** still pass.
- **By hand, with the owner's login:** a long command in a conversation, then `docker compose restart core`, then `docker network disconnect` for a minute.

## What changes in the documents

`docs/architecture.md`, "Known limits" and "Update" in `docs/installation.md`, `docs/tips.md`, the connection part of `AGENTS.md`, a line of amendment in the V1 design, and DEC-1 in the review.

## Left to the builder

- The names of the messages' fields, and the split between `AgentTurns` and `ConversationsService`.
- The order of the pull request's commits; the whole is one pull request, since half of it would lose events.

## Made more precise by the implementation

- **More messages for a lost turn:** "The agent stopped, turn lost." when the agent shuts down; "The agent no longer runs this turn, turn lost." when it comes back without it; "The agent could not take this turn, turn lost." when it cannot be sent.
- **A shutdown of the agent** is known by the code 1001 with its reason, "agent shutting down": a proxy that restarts sends the same code alone, and its turns are kept.
- **An empty piece of text** is dropped by the agent before it is numbered, since the core stores none.
- **A stop** is sent first, then stored. It fails for the user only when neither could be done.
- **A rare limit:** when Postgres may or may not have committed a new message, the user is told that it failed. If it was committed and the core restarts before it records the failure, this message runs.
- **A turn that the agent never received starts again as a waiting message:** with the configuration, the model check and the stop of that moment, never with those of its first start. Three times at most; then "The agent could not take this turn, turn lost.".
- **It never starts again more than 15 minutes after it was given** (`turns.started_at`): the agent may have run it, then given it up.
- **After an event that could not be stored,** the core stores nothing more of the turn, even while it shuts down: the number of a later event would settle the lost one.
- **A stop asked while the core shuts down** is stored for the next one. An answer is refused as offline, and its question stays open.
