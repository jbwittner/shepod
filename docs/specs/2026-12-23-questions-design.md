# Questions from the agents, with a waiting time to choose

December 23, 2026 · design · asked for by the project owner, waits for their approval. Points marked _(my call)_ are the builder's proposals. It completes the [V1 design](2026-12-18-v1-scope-design.md), and changes one of its rules: a question no longer waits without a limit by default.

## Intent

An agent can ask the user a question in the middle of a turn. If the user is there, they answer. If not, the agent goes on alone after a time that the owner chooses, and an absent user costs no quota.

**Today:** Claude's tool for questions is disabled (`DISALLOWED_TOOLS`), so Claude writes its question and ends its turn, or decides alone. The Codex driver does not exist yet.

**Out of scope:** asking for the permission to run a command; a notification outside the web screen; a question that survives a restart of the core or of the agent, which ends the turn today.

**What would make it a failure:** a model called again and again while nobody answers; a turn blocked for ever by accident; an agent that chose alone without saying so.

## What the user sees

1. The question appears in the conversation, as a card: its choices, a free answer, and the time left.
2. **They answer:** the turn goes on with their answer.
3. **They write an ordinary message instead** _(my call)_: it is the answer, as in Hermes.
4. **Nobody answers in time:** the card says so. The agent is told that nobody replied, and that it must decide and say what it chose.
5. **They stop the turn:** the question closes with it.

An answer that comes too late is refused, and the front end says why. The text stays in the message bar, to be sent as an ordinary message _(my call)_.

## The setting

`questionTimeout`, in `profile.yaml`, since it says how the agent behaves, like `maxTurns`:

```yaml
questionTimeout: 300
```

| Value         | What happens                                                   |
| ------------- | -------------------------------------------------------------- |
| 30 to 86,400  | seconds to wait, then the agent decides alone                  |
| `0`           | no waiting: the agent decides at once, for one that runs alone |
| `never`       | waits until an answer or a stop, the rule of the V1 design     |
| none written  | 300 seconds _(my call)_; Hermes waits 90                       |
| no repository | 300 seconds too                                                |

A change applies from the next turn, without a restart.

## Approaches

| When nobody answers                                | For                                    | Against                                                        |
| -------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------- |
| **Wait a chosen time, then decide** (owner's wish) | works whether the user is there or not | the agent may choose wrong, and the work done has used quota   |
| Wait without a limit (V1 design)                   | never a wrong choice                   | a turn stays open for days; with Codex, the wait can use quota |
| Never ask (today)                                  | nothing to build                       | the user cannot help in the middle of a turn                   |

## How it works

- **The agent holds the waiting time,** not the core: the turn runs there.
- **Contract** (version 4, with the [provider of an agent](2026-12-22-agent-provider-design.md) if it is not delivered yet):
  - an event `question_asked`: an identifier, 1 to 4 questions, each with its choices, whether several can be chosen, and the end of the wait;
  - an event `question_closed`: `answered`, `timed_out` or `cancelled`;
  - a message `question_answer` from the core to the agent. The agent ignores one for a question already closed.
- **Core:** it keeps both events in the conversation, so that a reloaded page shows the question again. It accepts one answer, and only for the question that is open.
- **One question at a time** in a turn _(my call)_: a second one waits for the first.

### Claude Code

- The tool `AskUserQuestion` is allowed again, also for a `read-only` profile, since it neither runs a command nor writes a file. With `0`, it stays disabled.
- The SDK calls the driver (`canUseTool`), which answers when the user does, or refuses with the message "nobody replied, decide" at the end of the wait. The model is not called meanwhile.
- **To check first:** that the SDK still asks the driver with `bypassPermissions`, which Shepod uses. The check runs the real Claude Code against a fake API, without a token, like `check:read-only`.

### Codex

Its question does not stop the turn, and the prototype saw it wait in a loop, with one model request each time ([results](../../spikes/codex-app-server/RESULTS.md)).

- **The first Codex driver always answers at once** that nobody can reply, whatever the setting. The front end says that the waiting time does not apply to this agent _(my call)_.
- **Then,** with the `sleep` tool off, the answer is sent with `turn/steer`, or starts a new turn when the first one has ended. This is delivered only once a real run has shown that no request is made during the wait. That run uses the owner's quota, so they are asked first.

## Order of work

1. The check of `canUseTool` with a fake API.
2. The contract, the setting, the core, the front end and the Claude driver. It depends neither on Codex nor on its login.
3. Codex, after its driver.

## Left to the builder

- The look of the card, and the exact texts.
- How long the wait may last without the agent being seen as stuck.
