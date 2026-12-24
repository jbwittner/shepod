# Questions from the agents, with a waiting time to choose

December 23, 2026 · design · asked for and approved by the project owner ([plan](../plans/2026-12-23-questions.md)). Points marked _(my call)_ are the builder's proposals. It completes the [V1 design](2026-12-18-v1-scope-design.md), and changes one of its rules: a question no longer waits without a limit by default.

**Delivered** for Claude Code on December 23, 2026, and for Codex on December 24.

## Intent

An agent can ask the user a question in the middle of a turn. If the user is there, they answer. If not, the agent goes on alone after a time that the owner sets, the same for Claude Code and Codex. With Claude Code, the wait costs no quota; with Codex, it can.

**Before:** Claude's tool for questions was disabled, so Claude wrote its question and ended its turn, or decided alone. The Codex driver did not exist.

**Out of scope:** asking for the permission to run a command; a notification outside the web screen; a question that survives a restart of the core or of the agent, which ends the turn today.

**What would make it a failure:** Claude called again and again while nobody answers; a turn blocked for ever by accident; an agent that chose alone without saying so.

## What the user sees

1. The question appears in the conversation, as a card: its choices, a free answer, and the time left.
2. **They answer:** the turn goes on with their answer.
3. **They write an ordinary message instead** _(my call)_: it is the answer, as in Hermes.
4. **Nobody answers in time:** the card says so. The agent is told that nobody replied, and that it must decide and say what it chose.
5. **They stop the turn:** the question closes with it.
6. **They are on another conversation:** the sidebar marks the one that waits for their answer, even when its agent is folded (owner's decision of 2026-12-23).

An answer that comes too late is refused, and the front end says why. The text stays in the message bar, to be sent as an ordinary message _(my call)_.

## The setting

`SHEPOD_QUESTION_TIMEOUT`, a variable of the agent, next to `SHEPOD_PROVIDER` and `SHEPOD_MODEL` (owner's decision of 2026-12-23). It has the same meaning for both providers, and each driver applies it with what its SDK offers.

```yaml
SHEPOD_QUESTION_TIMEOUT: "300"
```

| Value        | What happens                                                   |
| ------------ | -------------------------------------------------------------- |
| 30 to 86,400 | seconds to wait, then the agent decides alone                  |
| `0`          | no waiting: the agent decides at once, for one that runs alone |
| `never`      | waits until an answer or a stop, the rule of the V1 design     |
| not set      | 300 seconds _(my call)_; Hermes waits 90                       |
| other        | `/readyz` answers 503 and says what to correct                 |

A change restarts the agent. The profile says nothing about it, so the format of the repository does not change.

## Approaches

| When nobody answers                                | For                                    | Against                                                        |
| -------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------- |
| **Wait a chosen time, then decide** (owner's wish) | works whether the user is there or not | the agent may choose wrong, and the work done has used quota   |
| Wait without a limit (V1 design)                   | never a wrong choice                   | a turn stays open for days; with Codex, the wait can use quota |
| Never ask (before)                                 | nothing to build                       | the user cannot help in the middle of a turn                   |

## How it works

- **The agent holds the waiting time,** not the core: the turn runs there.
- **Contract** (version 4, for the questions alone; the [provider of an agent](2026-12-22-agent-provider-design.md) takes version 5):
  - an event `question_asked`: an identifier, 1 to 4 questions, each with its choices, whether several can be chosen, and the time to wait in seconds if there is a limit;
  - an event `question_closed`: `answered`, `timed_out` or `cancelled`, with the reply when there is one, so that the conversation shows it;
  - a message `question_answer` from the core to the agent. The agent ignores one for a question already closed;
  - a reply names the chosen options by their position, from 0, never by their label: labels are cut and redacted on their way to the user, so two of them may look the same. The driver finds the label that the model wrote.
- **Core:** it keeps both events in the conversation, so that a reloaded page shows the question again. It accepts one answer, and only for the question that is open. It confirms it to the user once the agent has taken it, so that an answer sent as the wait ends is never lost in silence.
- **One question at a time** in a turn _(my call)_: a second one waits for the first. Codex needs more, [below](#codex-delivered).

### Claude Code (delivered)

- The tool `AskUserQuestion` is allowed again, also for a `read-only` profile, since it neither runs a command nor writes a file. With `0`, it stays disabled.
- The SDK calls the driver (`canUseTool`), which answers when the user does, or refuses with the message "nobody replied, decide" at the end of the wait. The model is not called meanwhile.
- **Checked on December 23** with the real Claude Code and a fake API: the SDK asks the driver with `bypassPermissions`, although it warns that it will not, and no request is made during the wait.
- **Two side effects, closed:** once the driver can be asked, Claude Code also offers its plan mode, which nobody could approve, and asks for the approval of a few dangerous commands. The plan mode is disabled, and the driver refuses everything but a question, as today.

### Codex (delivered)

Its question does not stop the turn. **During the wait, Codex keeps its own behavior** (owner's decision of 2026-12-23): the model goes on, or waits with its `sleep` tool, with one model request each time ([results](../../spikes/codex-app-server/RESULTS.md)). Shepod does not change that, and accepts the quota that it uses.

- **The answer** goes to the turn with `turn/steer`, the ordinary call of `app-server` for a message in the middle of a turn. Without it, the answer would stay in the queue until the turn ends.
- **At the end of the wait,** the same call says that nobody replied, and that the model must decide and say what it chose. With `0`, it is sent at once.
- **If the turn ends before,** the question closes with it: Codex did not need the answer to finish. The user then writes an ordinary message.
- **With `never`,** an absent user costs quota until the model decides or the user stops the turn.
- **Seen in the prototype:** an answer sent with `turn/steer` reached the turn. The message "nobody replied" reaches the real Codex with a fake ChatGPT (`check:codex`); it was not tried on a real account.

**Settled with the driver:**

- **An answer is reported as taken only once the driver has delivered it** _(my call)_. If `turn/steer` is refused, because the turn has just ended, the conversation must not show the answer as given.
- **Codex may ask again while a question is open** _(my call)_, since its turn goes on: the text of the second question is shown at once, and its card opens when the first one closes.
- **With `0`, a question of Codex leaves a trace** in the conversation _(my call)_.
- **No question can be marked `isSecret`** _(my call)_: only another tool of Codex has this mark, and Shepod refuses it, since the reply would be stored and shown in clear.
- **The conversation still shows that Codex works** while its question is open _(my call)_.

## Order of work

1. **Done:** the check of `canUseTool` with a fake API, kept as a script, `check:questions`.
2. **Done:** the contract, the variable, the core, the front end and the Claude driver. The whole path ran with the real Claude Code and a fake API; that a real model says what it chose was not checked.
3. **Done:** Codex, with its driver: the event, the answer and the end of the wait, with `turn/steer`. The whole path ran with the real Codex and a fake ChatGPT, then one question was asked and answered with a real model.

## Left to the builder

- How long the wait may last without the agent being seen as stuck.
