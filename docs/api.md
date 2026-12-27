# HTTP API

| Port | Server | Serves                                  | Protected by                                 |
| ---- | ------ | --------------------------------------- | -------------------------------------------- |
| 8080 | core   | web screen, `/api`, `/livez`, `/readyz` | session cookie, on `/api` except the sign-in |
| 8081 | core   | the agents' WebSocket                   | `Authorization: Bearer <core token>`         |
| 8082 | agent  | `/livez`, `/readyz`, `/status`          | the same token, on `/status`                 |

## Example

Sign in, then list the agents. With the token of `pnpm dev`:

```bash
curl -c cookies.txt -H "Origin: http://localhost:8080" -H "Content-Type: application/json" \
  -d '{"token":"dev-front-token-demo"}' http://localhost:8080/api/session
```

```bash
curl -b cookies.txt http://localhost:8080/api/agents
```

**Every write needs an `Origin` header** that names the host it is sent to; otherwise, 403.

## Routes

| Route                                           | Does                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`, `GET`, `DELETE /api/session`            | signs in with `token`, checks the session, signs out                                                                                                                                                   |
| `GET /api/agents`                               | the [agents](#agents): their state, their provider and their models                                                                                                                                    |
| `GET /api/quotas`                               | the [quotas](#quotas) of each subscription, as last read by the agents                                                                                                                                 |
| `GET /api/conversations`                        | the 500 most recently active                                                                                                                                                                           |
| `POST /api/conversations`                       | starts one: `agent`, `text`, optional `model` → 201                                                                                                                                                    |
| `GET /api/conversations/<id>`                   | one conversation                                                                                                                                                                                       |
| `POST /api/conversations/<id>/turns`            | sends a message: `text`, optional `model` → 202; it waits for those before it                                                                                                                          |
| `POST /api/conversations/<id>/stop`             | stops a turn: `turnId` → 202, even if it is not running                                                                                                                                                |
| `POST /api/conversations/<id>/cancel`           | cancels a message that has not started: `turnId` → 204; the agent never receives it                                                                                                                    |
| `POST /api/conversations/<id>/answer`           | answers the agent's open question: `turnId`, `questionId`, `reply` → 202 once the agent took it                                                                                                        |
| `GET /api/conversations/<id>/events`            | its events, as server-sent events                                                                                                                                                                      |
| `GET /api/conversations/<id>/commands/<number>` | a command and what it printed; `<number>` is the one of its `tool_started` event. `{}` when nothing was kept, 404 when this event starts no tool. [It may hold a secret](interface.md#follow-the-work) |
| `GET /api/configuration`                        | the profiles' repository: version, last check, agents, errors                                                                                                                                          |
| `POST /api/configuration/check`                 | reads it now → `new_version`, `unchanged` or `failed`                                                                                                                                                  |
| `GET /api/configuration/agents/<name>`          | an agent's settings, `SOUL.md`, skills and sub-agents                                                                                                                                                  |

## Agents

What `GET /api/agents` says of an agent's models:

| Field      | Value                                                                               |
| ---------- | ----------------------------------------------------------------------------------- |
| `provider` | whose agent runs the turns: `claude-code` or `codex`                                |
| `model`    | its default model, from its variable `SHEPOD_MODEL`                                 |
| `models`   | the models it offers for a message; empty while the core does not know its provider |

The core keeps what an agent announced last, even once it is offline, until the core restarts. An agent that has not connected since then has neither `provider` nor `model`.

## Quotas

`GET /api/quotas` gives one entry for each account of a provider, with the agents that use it. Its name is not known: it is told apart by a fingerprint, which stays in the core.

| Field                   | Value                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `provider`              | `claude-code` or `codex`                                                              |
| `agents`                | the agents of this account, sorted                                                    |
| `windows[].minutes`     | the length of the window: 300 for 5 hours, 10080 for a week                           |
| `windows[].usedPercent` | the share used, from 0 to 100, at `readAt`                                            |
| `windows[].resetsAt`    | when the window starts again; absent when the provider did not say it                 |
| `windows[].readAt`      | when the core received this reading, the most recent of all the agents of the account |

Claude Code gives its quotas during a turn only, Codex every 5 minutes. A reading older than 7 days is left out.

## Errors

| Status | When                                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| 400    | invalid body or id, or choices that do not fit the question                                                |
| 401    | no session                                                                                                 |
| 403    | a write without the right `Origin`                                                                         |
| 404    | unknown conversation or agent, or an agent without a usable configuration                                  |
| 409    | the agent cannot take it: `agent_offline`, `agent_not_ready`, `agent_needs_update`, `agent_not_configured` |
| 409    | the agent does not offer the chosen model: `model_not_offered`                                             |
| 409    | the agent no longer waits for this answer, or did not confirm it in 45 s: `question_closed`                |
| 409    | the message to cancel has started, ended or been cancelled already: `turn_not_waiting`                     |
| 409    | `POST /api/configuration/check` without a repository: `no_repository`                                      |
| 413    | body over 121 kB for `/api/conversations*`, 100 kB elsewhere                                               |
| 429    | ten wrong tokens were sent to sign in within a minute: `Retry-After` gives the seconds to wait             |
| 503    | Postgres is unavailable                                                                                    |

Without `model`, a message is answered by the agent's default model, whatever the previous ones chose. The models allowed are the `models` of the [agent](#agents) and its default one, with or without a configuration repository.

The message of an `agent_not_ready` names what to correct: `The agent "demo" is not ready, to correct: variable SHEPOD_CLAUDE_OAUTH_TOKEN.`

**A message that waits is checked again** when its turn starts. If the agent no longer offers its model, the turn fails with the words of `model_not_offered`: the model never changes in silence.

A message answered with 400, 404 or 409 is not stored.

**The `reply` to a question** is one of:

- `{"kind":"choices","choices":[[0],[0,2]]}`: one list for each question, in order, with the positions of the chosen options, from 0. Here, the first option of the first question, then the first and the third of the second one, which must accept several (`isMultiple`);
- `{"kind":"message","text":"…"}`: an ordinary message, which answers all the questions.

The `state` of a conversation is `waiting` while its question is open. A message sent to `/turns` meanwhile does not answer it: it waits until the turn ends. To answer in words, send a `message` reply to `/answer`, as the message bar of the web screen does.

## Events

- **Reconnect** with `Last-Event-ID`: the stream replays what follows, then goes on.
- **A comment every 15 seconds** keeps proxies from closing it.
- **The core closes it** at shutdown, when Postgres fails during the replay, or for a browser more than 1 MiB late.

## Health

| Route     | 200 when      | 503 when                                                                              |
| --------- | ------------- | ------------------------------------------------------------------------------------- |
| `/livez`  | process alive | never; an agent's does not depend on the core                                         |
| `/readyz` | ready to work | core: `shutting_down`, `database_unavailable`; agent: what it misses, or must correct |
