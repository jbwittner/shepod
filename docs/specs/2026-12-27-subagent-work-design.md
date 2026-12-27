# The work of a sub-agent

December 27, 2026 · design · approved by the owner on the same day, with the steps stored by the core and shown live.

## Intent

A conversation shows of a sub-agent only one line, and whether it failed. The user wants to see what happens in it, with Claude as with Codex.

## Goals

- **Click on the line of a sub-agent** to open its work below it: its messages, its commands and its other tools, in order. Each command opens as those of the agent do.
- **Live** while it works, and also in an old conversation, after a restart of the core, and while the agent is offline.
- **Bounded:** the work of a sub-agent never stops a turn, and the screen says how many steps are missing.

## Non-goals

- What the model thinks before it answers.
- Writing to a sub-agent, or stopping it alone.
- The inside of a sub-agent that another sub-agent started: it is one step, with its name.
- The conversations made before this feature: they do not hold the steps.

## Approaches

| Approach                                                    | For                                   | Against                                   |
| ----------------------------------------------------------- | ------------------------------------- | ----------------------------------------- |
| **Stored by the core, sent in the stream** (owner's choice) | live; works when the agent is offline | more events in the stream                 |
| Stored by the core, read on click                           | a lighter stream                      | not live, or a second stream              |
| Read in the agent's session files on click                  | nothing more in the database          | nothing to read once the agent is offline |

The outputs of the commands stay out of the stream: they are read on click, as for the agent's own ones.

## Design

### The contract, version 10

| Event           | What it gains                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `tool_started`  | `parentToolUseId`, for the step of a sub-agent: the tool that shows this sub-agent                        |
| `tool_finished` | the same, and `omittedSteps` at the end of a sub-agent of which steps were left out                       |
| `subagent_text` | new: `parentToolUseId`, `text`, and `isTask`, true for what the sub-agent was asked rather than a message |

- The front contract has the same event and the same fields. The content of an event is JSON: no migration.
- **The core is updated before the agents:** a core of version 10 accepts an agent of version 9, whose sub-agents stay one line. A core of version 9 refuses an agent of version 10, so nothing is translated for it.

### The agent

- **The text comes message by message,** not letter by letter. Each message is whole, so its tokens are masked at once, apart from the text of the agent, which goes on meanwhile.
- **Limits:** `SubagentSteps` keeps the first 200 steps of each sub-agent, and 1,000,000 characters of messages for a whole turn. What is past them is dropped before it is numbered, and counted. A message is cut at 16,000 characters. The outputs of the commands keep their own limit, in `TurnOutbox`.
- **Claude:** the option `forwardSubagentText` gives the messages. The task is the `prompt` of the tool `Agent`. Claude Code gives no structured result for a command of a sub-agent that succeeded: its output is read in the text that the model gets, from which the mark `<persisted-output>` of a long output is removed.
- **Codex:** the notifications of the thread of a sub-agent were already read, to count its steps. Codex 0.179.0 does not give the task in them, which is therefore not shown.

### The screen

- The line is closed at first. It says the number of steps: a step is a message or a tool, and those that were not kept count too.
- The task, when it is known, comes first, and is no step.
- "12 more steps were not kept." comes last. While the sub-agent works, or when the turn was cut, this number is not known: "Only the first 200 steps are kept."
- A step that still runs when its sub-agent ends, or the turn, is shown as failed.
- A sub-agent of which nothing is known keeps its former line, which does not open.
- Opening one stops the page from following the answer, as for a command.

## Secrets

The tokens that Shepod knows are masked in the messages, the task, the commands and their outputs. **Any other secret is stored in the core's database and shown,** as for the commands of the agent: see the [details of a command](2026-12-27-command-details-design.md#secrets).

## Checks

`check:codex` and `check:questions` run a sub-agent that starts another one, with the real Codex and the real Claude Code and a fake API. The format of what Claude Code gives is not documented: run `check:questions` after each change of the version of the SDK.
