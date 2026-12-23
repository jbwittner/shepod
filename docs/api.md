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

| Route                                  | Does                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `POST`, `GET`, `DELETE /api/session`   | signs in with `token`, checks the session, signs out                                            |
| `GET /api/agents`                      | the agents and their state                                                                      |
| `GET /api/conversations`               | the 500 most recently active                                                                    |
| `POST /api/conversations`              | starts one: `agent`, `text`, optional `model` → 201                                             |
| `GET /api/conversations/<id>`          | one conversation                                                                                |
| `POST /api/conversations/<id>/turns`   | sends a message: `text`, optional `model` → 202; it waits for those before it                   |
| `POST /api/conversations/<id>/stop`    | stops a turn: `turnId` → 202, even if it is not running                                         |
| `POST /api/conversations/<id>/answer`  | answers the agent's open question: `turnId`, `questionId`, `reply` → 202 once the agent took it |
| `GET /api/conversations/<id>/events`   | its events, as server-sent events                                                               |
| `GET /api/configuration`               | the profiles' repository: version, last check, agents, errors                                   |
| `POST /api/configuration/check`        | reads it now → `new_version`, `unchanged` or `failed`                                           |
| `GET /api/configuration/agents/<name>` | an agent's settings, `SOUL.md`, skills and sub-agents                                           |

## Errors

| Status | When                                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| 400    | invalid body or id, or choices that do not fit the question                                                |
| 401    | no session                                                                                                 |
| 403    | a write without the right `Origin`                                                                         |
| 404    | unknown conversation or agent, or an agent without a usable configuration                                  |
| 409    | the agent cannot take it: `agent_offline`, `agent_not_ready`, `agent_needs_update`, `agent_not_configured` |
| 409    | the agent no longer waits for this answer: `question_closed`                                               |
| 413    | body over 121 kB for `/api/conversations*`, 100 kB elsewhere                                               |
| 503    | Postgres is unavailable                                                                                    |

Without `model`, a message is answered by the profile's model, whatever the previous ones chose. The models allowed are in [`models.ts`](../packages/common/src/front-api/models.ts); without a configuration repository, choosing one is a 409.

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

| Route     | 200 when      | 503 when                                                                         |
| --------- | ------------- | -------------------------------------------------------------------------------- |
| `/livez`  | process alive | never; an agent's does not depend on the core                                    |
| `/readyz` | ready to work | core: `shutting_down`, `database_unavailable`; agent: the list of what it misses |
