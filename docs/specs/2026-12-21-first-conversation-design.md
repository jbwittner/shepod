# The first conversation with Claude

December 21, 2026 · design · scope and approach approved by the project owner in the conversation. Points marked _(my call)_ are the builder's proposals. It details part of milestone 2a of the [V1 design](2026-12-18-v1-scope-design.md) and amends it where the last section says so.

## Intent

Write to an agent from the front end and see Claude's answer appear as it is written. Until now an agent only introduces itself to the core; this change makes Shepod do the thing it exists for, through every layer: front end, core, Postgres, agent, Claude SDK.

## Goals

1. Choose an agent, write a message, and read the answer as it streams, rendered as Markdown, with one simple line per tool used.
2. Stop the turn in progress.
3. Find conversations again after reloading the page or restarting the core.
4. One turn at a time per conversation: a message sent meanwhile waits for its turn. Different conversations run in parallel.
5. A turn never stays "running" for ever: when the agent, the connection or the core goes away, it ends as failed, with a message that says why.
6. Without its Claude token, an agent shows as "not ready", with the name of the missing variable.

## Non-goals

- In later pull requests: profiles (`SOUL.md`, skills, model), Git repositories and worktrees, OpenAPI documents, the global SSE stream.
- In milestone 2b: turns that resume after a restart, resending of unacknowledged events, the agent's questions.
- Later milestones: Codex, changes view, terminal, attachments, cost and quotas, deletion or renaming of a conversation.

## Anti-goals

- An answer lost or shown twice after the browser reconnects.
- A Claude token in a log, an error message, a recording or the core.
- Raw HTML or remote images from an agent's answer reaching the browser: an image address can leak data.
- Tests that depend on a Claude account.

## Approaches

| Approach                                               | Trade-offs                                                                                                       | Decision   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------- |
| One conversation end to end, in an empty folder        | An answer on screen soonest, every layer proven. The agent does not work on a repository yet                     | **Chosen** |
| Profiles and worktrees first                           | Useful on real code sooner, but a much larger pull request and an answer on screen later                         | Not chosen |
| Wait for the Codex prototype (V1 design's milestone 1) | `AgentDriver` frozen once. Blocks everything on a prototype; the interface is internal to the agent, so it moves | Not chosen |

## Design

### What the user sees

Follows the "V6-E2" (conversation) and "Nouvelle" (new conversation) screens of the design, with English labels. Tabs, quotas and navigation entries for features that do not exist are left out.

- **Sidebar:** "+ New conversation", then each agent with its state and its conversations, newest first. Clicking an agent that can take a message opens the new conversation with it chosen (`/?agent=<name>`). The conversations of one agent, or of all, can be folded; the browser remembers it. On a phone, it opens from a button.
- **New conversation (`/`):** a card per agent. An agent that is offline, not ready or needs updating cannot be chosen, and its card says why. A text area and "Start".
- **Conversation (`/conversations/<id>`):** title, "Stop the turn" while one runs, the messages, and the input. The title is the first line of the first message, cut at 80 characters _(my call)_.
- **Waiting message:** shown with "waiting for the current turn". Stopping ends only the turn in progress; the next message then starts _(my call)_.
- **Code** is highlighted, with a copy button. The Markdown library colors the usual languages, Java, Rust and C# included; an unknown one shows as plain text.

### Contracts (`common`)

**Agent protocol, version 2.** An agent of version 1 is still accepted, but the core gives it no turn: it shows as "needs updating".

- `hello` gains an optional `missing`: the names of what the agent lacks to work. Secrets are read at startup, so sending it once per connection is enough.
- Core → agent: `turn_start` (conversation, turn, text, `hasHistory`) and `turn_stop` (turn).
- Agent → core: `turn_event` (turn, event). Events: `text_delta`, `tool_started`, `tool_finished`, `context_lost`, `model_used` (the exact name of the model, at the start of the answer and each time it changes; shown under the answer, sub-agents' models left out), then exactly one of `completed`, `stopped`, `failed`.

**Front API.**

| Route                                | Answer                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `GET /api/conversations`             | the 500 most recently active, newest first                                 |
| `POST /api/conversations`            | 201 with the conversation; body: agent and first message                   |
| `GET /api/conversations/<id>`        | the conversation                                                           |
| `POST /api/conversations/<id>/turns` | 202; body: the message                                                     |
| `POST /api/conversations/<id>/stop`  | 202; body: the turn to stop, ignored when it no longer runs                |
| `GET /api/conversations/<id>/events` | the SSE stream: past events, then new ones, each with a number as its `id` |

Errors: 400 invalid body or id, 404 unknown conversation or agent, 409 with a code (`agent_offline`, `agent_not_ready`, `agent_needs_update`), 503 while Postgres is unavailable. A refused message is not stored: the text stays in the input.

**Bounds** _(my call)_: message 20,000 characters, text of one event 16,000, tool summary 200, failure message 2,000. JSON may write one character as six bytes, so the body limit of `/api/conversations*` is about 121 kB; the other routes keep Express' 100 kB.

### Core

- **Tables,** created by a TypeORM migration that runs when the core connects: `conversations`, `turns` (`queued`, `running`, `completed`, `stopped`, `failed`) and `events`. A partial unique index allows one running turn per conversation.
- **Events are numbered** per conversation, without gaps, in the transaction that writes them. An event reaches the browsers only once it is stored, so the stream and a later reload always agree.
- **Text is batched** for 100 ms, or until any other event, before it is written.
- **Order:** the work of one conversation runs one piece at a time, conversations are independent of each other.
- **The stream** subscribes first, replays from `Last-Event-ID`, then sends what arrived meanwhile without repeating it. It sends a keepalive every 15 s, closes at shutdown, and drops a browser more than 1 MiB late, which reconnects by itself.
- **When things go away:**
  - the agent's connection closes: the turns given to that connection fail, and so do the waiting ones of the same conversations;
  - the core starts: the turns left running or waiting by the previous run fail with "The core restarted, turn lost.";
  - Postgres fails or stops answering during a turn (every query is bounded in time): the core stops the turn at the agent, and records the failure as soon as Postgres answers.
- An event about a turn that has ended, or that was given to another connection, is dropped.

### Agent

- **Folder:** `~/sessions/<conversation id>`, empty at first. The id is a UUID, checked by the contract before it becomes a path.
- **`AgentDriver`:** one method that runs a turn and gives its events, with a signal to stop it. It is provisional until the Codex driver exists. The turn runner, common to all drivers, guarantees the single final event and the bounds.
- **When the connection to the core drops,** the agent stops its turns: the core has already failed them.
- **Claude driver:**
  - permissions bypassed (the container is the boundary, as the V1 design accepts), Claude Code's system prompt, `settingSources: ["project"]`;
  - `AskUserQuestion` disabled until milestone 2b, since nobody could answer; `Monitor`, `Workflow`, `CronCreate` and `ScheduleWakeup` disabled too, since they promise work after the turn, which Shepod cannot run yet;
  - the Claude session has the conversation's id, so nobody stores a second identifier. If the session is gone (lost disk) although the conversation has history, Claude starts over and the conversation says "Context lost: the agent starts over.";
  - sub-agents and commands stay in the foreground (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, whatever the agent's environment says): the turn ends with Claude's first result and its process soon after, so background work would be lost;
  - sub-agents' messages are not shown;
  - stopping asks Claude to interrupt, and kills the process if it has not ended after 5 s.
- **Token:** `SHEPOD_CLAUDE_OAUTH_TOKEN`, read at startup, removed from the process's environment, given only to the SDK's process. An inherited `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` is not passed on, so that it cannot silently replace the token. Commands Claude runs may see the token, as the V1 design accepts.
- **Development:** `pnpm dev` runs the agent outside any container, so Claude would act on the developer's machine without asking. `dev.env.example` therefore leaves the token out: the agent is not ready until the developer adds it knowingly. Real conversations use Docker Compose _(my call)_.

### Tests

- No test calls Claude. The driver's tests replay exchanges recorded once with the real SDK, passed through a redaction function before they are committed. The owner supplies the token for that recording.
- The conversation's rules are tested against an in-memory store; the TypeORM store and the migration against a real Postgres.
- Before the pull request, a real run with Docker Compose: stream, tool, stop, reload, agent killed during a turn, core restarted during a turn, agent's volume deleted.

## Costs to know

- The Claude SDK ships Claude Code's binary: about 330 MB more in the agent's image.
- Anthropic's documentation reserves subscription tokens for a person's own use, and asks products built for others to use API keys. The V1 design's token suits a personal installation; API keys are not supported by this change.

## What this amends in the V1 design

- Milestone 1 (Codex prototype) no longer comes before the Claude driver; it moves to the start of milestone 3.
- An agent's `/readyz` requires `SHEPOD_CLAUDE_OAUTH_TOKEN` until profiles say which SDK an agent uses.
- Code is highlighted by svelte-streamdown's own highlighter instead of highlight.js.

## Left to the builder

The visual details within the design's screens, the wording of the tool lines, the names of internal classes.
