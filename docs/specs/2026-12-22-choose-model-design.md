# Choosing the model of a conversation

December 22, 2026 · design · approved by the project owner in the conversation. Points marked _(my call)_ are the builder's proposals. It amends the [profiles design](2026-12-22-profiles-design.md): the model of `profile.yaml` becomes a default.

## Intent

Adapt the power and the cost to the task without a commit in the agents' repository. The message bar shows the model of the agent's profile, and the user can choose another one.

## What the user sees

- **A selector in the message bar,** when a conversation starts and in an existing one. Its first choice is the profile's model, marked "(profile)"; the others follow.
- **The choice belongs to the conversation.** It is recorded with each message sent, and found again after a reload. A choice that no message carried yet is lost with the page, like the text being written _(my call)_.
- **It applies from the next message sent.** A message that runs or waits keeps its model.
- **Choosing "(profile)" again** follows the profile, even when Git changes its model.
- **Nothing else changes:** effort, permissions, skills, and the sub-agents' own models.
- **Without a configuration repository** there is no profile, so no selector; the core refuses a chosen model rather than ignoring it _(my call)_.

Known cost: changing the model in a conversation loses its prompt cache.

## Approaches

| Where the list comes from     | For                             | Against                          |
| ----------------------------- | ------------------------------- | -------------------------------- |
| **in Shepod's code** (chosen) | nothing to configure            | a new model needs a release      |
| `models:` in `shepod.yaml`    | a new model needs a commit only | one more thing to write          |
| free text                     | no list                         | a typo is only known at the turn |

The list is in `common`: Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5. **A model enters it only if it accepts the five levels of `effort`,** since the profile's level is kept.

## How it works

- **The core replaces `settings.model`** in the configuration of the turn. The agent already receives a configuration again when it differs, without the files it holds: the protocol and the agent do not change.
- **`model` is optional in both requests that send a message;** absent means the profile's. A value out of the list is a 400.
- **Two nullable columns:** `turns.model`, since a message that waits keeps its choice, and `conversations.model`, the choice of the last message.
- **A recorded model that leaves the list** keeps the conversation readable; the selector then goes back to the profile's.
