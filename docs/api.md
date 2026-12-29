# HTTP API

| Port | Server | Serves                                  | Protected by                                 |
| ---- | ------ | --------------------------------------- | -------------------------------------------- |
| 8080 | core   | web screen, `/api`, `/livez`, `/readyz` | session cookie, on `/api` except the sign-in |
| 8081 | core   | the agents' WebSocket, `/attachments`   | `Authorization: Bearer <core token>`         |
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
| `POST /api/attachments`                         | sends a [file](#files) → 201                                                                                                                                                                           |
| `GET`, `HEAD /api/attachments/<id>`             | its content; `HEAD` only says whether it is there                                                                                                                                                      |
| `DELETE /api/attachments/<id>`                  | deletes a file that no message has → 204, 404 otherwise                                                                                                                                                |
| `GET /api/conversations`                        | the 500 most recently active                                                                                                                                                                           |
| `POST /api/conversations`                       | starts one: `agent`, `text`, optional `model` and `attachments` → 201                                                                                                                                  |
| `GET /api/conversations/<id>`                   | one conversation                                                                                                                                                                                       |
| `GET /api/conversations/<id>/loss`              | the work that a [deletion](#delete-a-conversation) would lose: `repositories`, `omittedRepositories`, `looseFiles`, `isSearchCut`                                                                      |
| `DELETE /api/conversations/<id>`                | [deletes it](#delete-a-conversation) for good → 204                                                                                                                                                    |
| `POST /api/conversations/<id>/turns`            | sends a message: `text`, optional `model` and `attachments` → 202; it waits for those before it                                                                                                        |
| `POST /api/conversations/<id>/stop`             | stops a turn, and cancels the messages that wait behind it: `turnId` → 202, even if it is not running; it then cancels nothing                                                                         |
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

`pendingDeletions` is how many [deletions](#delete-a-conversation) the agent did not confirm yet.

The core keeps what an agent announced last, even once it is offline, until the core restarts. An agent that has not connected since then has neither `provider` nor `model`.

## Files

1. **Send each file** as the raw body of a request, with its name percent-encoded in a header:

   ```bash
   curl -b cookies.txt -H "Origin: http://localhost:8080" -H "Content-Type: application/octet-stream" \
     -H "X-Attachment-Name: server.log" --data-binary @server.log http://localhost:8080/api/attachments
   ```

2. **Name them in the message:** `"attachments": ["<id>"]`, 10 at most and 25 MB in all.

| Field             | Value                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `id`              | names the file in a message                                                                      |
| `name`            | as given, without control characters, 255 characters at most                                     |
| `mediaType`       | `image/png`, `image/jpeg`, `image/gif`, `image/webp`, or `application/octet-stream` for the rest |
| `size`            | in bytes, 10 MB at most                                                                          |
| `width`, `height` | of an image, in pixels, when its header gives them                                               |

- **The core finds the type in the content,** whatever the name says. Only the images are shown by a browser: any other file is downloaded, HTML and SVG included.
- **A file belongs to the conversation** of its first message: another message of this conversation may name it again, not one of another conversation.
- **A file that no message has** is deleted after 7 days.
- **On port 8081,** `GET /attachments/<id>` gives an agent the files of its own conversations, with its token. Any other request there still answers 426.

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

## Delete a conversation

`DELETE /api/conversations/<id>` stops its turn, and removes its history and its files from the core at once. The agent then removes its folder, its session and the files it received: now, or when it connects again if it is offline. The core asks again every 10 minutes until the agent confirms it. **Nothing brings a conversation back.**

Ask `GET /api/conversations/<id>/loss` first. The agent counts what exists nowhere else, and changes nothing:

| Field                                    | Value                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| `repositories[].path`                    | the repository, from the conversation's folder; empty for this folder itself |
| `repositories[].counts.uncommittedFiles` | the files that differ from the last commit, without those that Git ignores   |
| `repositories[].counts.unpushedCommits`  | the commits that no remote had at the last fetch or push of the agent        |
| `repositories[].counts.stashes`          | the stashes                                                                  |
| `omittedRepositories`                    | how many repositories were not checked, beyond the first 50                  |
| `looseFiles`                             | the files outside of any repository                                          |
| `isSearchCut`                            | whether a part of the folder could not be searched                           |

A repository without `counts` could not be read. Never take it for a clean one.

## Errors

| Status | When                                                                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | invalid body or id, or choices that do not fit the question                                                                                                         |
| 401    | no session                                                                                                                                                          |
| 403    | a write without the right `Origin`                                                                                                                                  |
| 404    | unknown conversation or agent, or an agent without a usable configuration                                                                                           |
| 409    | the agent cannot take it: `agent_offline`, `agent_not_ready`, `agent_needs_update`, `agent_not_configured`                                                          |
| 409    | the agent does not offer the chosen model: `model_not_offered`                                                                                                      |
| 409    | the agent no longer waits for this answer, or did not confirm it in 45 s: `question_closed`                                                                         |
| 409    | the message to cancel has started, ended or been cancelled already: `turn_not_waiting`                                                                              |
| 409    | a file of the message is gone: `attachment_missing`                                                                                                                 |
| 409    | a file of the message belongs to another conversation, such as the one that a first attempt started: `attachment_elsewhere`                                         |
| 409    | `/loss` cannot be checked: `agent_offline`, `agent_needs_update`, `agent_removed`, or the reason that the agent gives. The conversation can be deleted all the same |
| 409    | `POST /api/configuration/check` without a repository: `no_repository`                                                                                               |
| 413    | body over 121 kB for `/api/conversations*`, 100 kB elsewhere; a file over 10 MB; more than 25 MB of files in a message                                              |
| 429    | ten wrong tokens were sent to sign in within a minute: `Retry-After` gives the seconds to wait                                                                      |
| 503    | Postgres is unavailable                                                                                                                                             |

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
