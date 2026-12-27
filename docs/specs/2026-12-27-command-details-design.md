# The details of a command

December 27, 2026 · design · approved by the owner on the same day, with details loaded on click. What the implementation changed is in [its last section](#what-the-implementation-changed).

## Intent

A conversation shows of a command only a cut summary, and whether it failed. The user wants to click on it to read the whole command, its output and its error, with Claude as with Codex, and in an old conversation too.

## Goals

- **Click on a command** to read it, with what it printed. It works while the agent is offline, and after a restart of the core.
- **Bounded:** the start and the end of a long output are kept, and the screen says what is missing.
- **Shepod's own tokens are masked,** even when an output cuts them in pieces.

## Non-goals

- The output of a command while it runs.
- The details of the other tools (files read or changed, searches).
- The commands of the sub-agents. _Added since by the [design of the work of a sub-agent](2026-12-27-subagent-work-design.md)._

## Anti-goals

- An event stream or a replay made slow by outputs that nobody reads.
- A turn that is stopped because the outputs of its commands took too much room.
- A promise that an output holds no secret: see [Secrets](#secrets).

## Approaches

| Approach                                                 | For                                           | Against                                               |
| -------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| **Stored by the core, loaded on click** (owner's choice) | light stream; works when the agent is offline | one more route                                        |
| Stored by the core, sent in the event stream             | no new route                                  | each opening of a conversation downloads every output |
| Kept by the agent, asked on click                        | nothing more in the database                  | nothing to read once the agent is offline or replaced |

## Design

### The contract, version 7

`tool_started` and `tool_finished` gain an optional `details`, given for a command only:

| Event           | `details`                                                          |
| --------------- | ------------------------------------------------------------------ |
| `tool_started`  | `command`                                                          |
| `tool_finished` | `output`, `error`, `exitCode` and `isOutputCut`, each one optional |

A kept text is `{ start, omitted, end }`: at most 16,000 characters on each side, and the number of characters left out between them. A command keeps its start only. `isOutputCut` says that the provider itself had already cut the output, so that `omitted` does not count everything.

- **The core is updated before the agents,** as for each version: a core of version 7 accepts an agent of version 6, but a core of version 6 refuses an agent of version 7.
- As a second protection, since the schemas of version 6 are strict, the agent removes `details` when it sends an event to a core of version 6, and not before, since an event may be kept for a core that is updated meanwhile.
- `TURNS_PROTOCOL_VERSION` stays 6: an agent of version 6 takes turns, and its commands have no details. An agent of version 5 is now refused.

### The agent

- Each driver masks the tokens **in the whole text, then cuts it**. Color codes are removed first: one of them in the middle of a token would hide it from the redactor.
- `TurnOutbox` keeps at most 16 MiB of events that the core did not acknowledge, past which it stops the turn. Details may only fill the first half: beyond it, an event is kept without its details.
- The largest event stays under the 1 MiB that the core accepts, even when JSON escapes each of its characters.

### The core

- The details are stored in the `content` of the event, which is JSON: no migration.
- They are removed from everything that leaves the store as an event, live or replayed.
- `GET /api/conversations/<id>/commands/<number>` gives them, behind the session like the other routes. `<number>` is that of the `tool_started` event. The answer is an empty object when nothing was kept, and 404 when this event is no tool.

### The screen

- The line of a command opens and closes. It is closed at first, and the details are read when it opens, then again when the command ends.
- Labelled blocks: **Command**, **Output**, **Error**, and the exit code when it is not 0.
- Between the two parts of a cut text: "Output cut: 184,320 characters not kept".
- Without details: "No details were kept for this command: it ran before this feature, with an older agent, or while the core was away." The last case is that of the outbox.
- The word "(cut)" beside the label too, since the notice is far below the start of the text.
- Opening a command stops the page from following the answer, which would move the command away.

## Secrets

The agent masks the tokens that Shepod knows: the token of Claude or the login of Codex, and now `SHEPOD_CORE_TOKEN`. A token that a command encodes, or a piece of one under 16 characters, is not recognized. **Any other secret that a command prints is stored in the core's database and shown**, such as the content of a `.env` file or a key of the project. The documentation says so.

## Tests

- Unit tests for the cut, the masking (in pieces, across the cut), the limits of the outbox, both contract versions, the store with a NUL character, the route and the reader of the page.
- `check:codex` and `check:questions` run a command with the real Codex and the real Claude Code, whose formats are not documented.

## What the implementation changed

The design expected two blocks for Claude, one for each output. The real Claude Code does otherwise:

- **It merges the error output into the output,** as Codex does. The **Error** block therefore only shows when Claude Code gives an error text apart, for example when it could not run the command.
- **It gives a failed command as one text,** `Error: Exit code 3` followed by the output. Shepod reads the exit code in it.
- **It cuts long outputs by itself:** the first 30,000 characters of a command that succeeds, about 10,000 for one that fails. The end of a long output is then lost for Shepod, and the screen says that the output was already cut. Shepod does not read the file where Claude Code keeps the whole output.
