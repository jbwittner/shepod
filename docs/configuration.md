# Configuration

## Environment variables

Everything is an environment variable, secrets included: Shepod reads no secret file. In development, the core and the agent load them from `packages/core/dev.env` and `packages/agent/dev.env`, created from the `dev.env.example` next to them (see [Getting started to develop](development.md#the-devenv-files)).

| Variable                          | Module | Default                          | Meaning                                                                                                                               |
| --------------------------------- | ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `SHEPOD_HTTP_PORT`                | both   | `8080` / `8082`                  | front end and API (core), status API (agent)                                                                                          |
| `SHEPOD_AGENT_PORT`               | core   | `8081`                           | agents' WebSocket                                                                                                                     |
| `SHEPOD_STATIC_DIR`               | core   | none (`/app/front` in the image) | built front end; without it the core serves the API only                                                                              |
| `SHEPOD_CONFIG_REPOSITORY_URL`    | core   | none                             | `https://` address of the Git repository that holds the agents' profiles and skills; without it, every agent has the default settings |
| `SHEPOD_CONFIG_REPOSITORY_BRANCH` | core   | `main`                           | the branch to follow                                                                                                                  |
| `SHEPOD_AGENT_NAME`               | agent  | required                         | the agent's name, the same as its token file in the core                                                                              |
| `SHEPOD_CORE_URL`                 | agent  | `ws://localhost:8081`            | the core's WebSocket                                                                                                                  |

With Docker Compose, `compose.yaml` also reads `SHEPOD_HTTP_PORT` (the core's host port), `SHEPOD_IMAGE_PREFIX` (the registry and owner of the images, `ghcr.io/jbwittner` by default: the images are `<prefix>/shepod-core` and `<prefix>/shepod-agent`) and `SHEPOD_VERSION` (their tag, `dev` by default, the tag of the images built from sources).

## Secrets

| Variable                         | Read by | Content                                                                                            |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------------------- |
| `SHEPOD_DATABASE_URL`            | core    | the Postgres connection URL, password included: `postgres://` or `postgresql://`                   |
| `SHEPOD_CORE_TOKENS`             | core    | each agent's token, as `<agent>=<token>` entries separated by commas, spaces or lines              |
| `SHEPOD_CORE_TOKEN`              | agent   | this agent's token, the same value as its entry in the core's `SHEPOD_CORE_TOKENS`                 |
| `SHEPOD_CLAUDE_OAUTH_TOKEN`      | agent   | the owner's Claude token, created by `claude setup-token`                                          |
| `SHEPOD_FRONT_TOKEN`             | core    | the access token of the sign-in page, from 16 to 1024 characters                                   |
| `SHEPOD_CONFIG_REPOSITORY_TOKEN` | core    | what reads the configuration repository, with read access to it only; none for a public repository |

- **Read once at startup**, then removed from the process's environment, so that no child process (an SDK's shell, a tool) inherits them. Changing a secret or adding an agent needs a restart.
- The core stops at once, with an error that names the variable and never quotes its value, when `SHEPOD_DATABASE_URL` is missing or not a Postgres URL, when `SHEPOD_FRONT_TOKEN` is missing, shorter than 16 or longer than 1024 characters (the core never runs without a sign-in), or when an entry of `SHEPOD_CORE_TOKENS` is malformed (named by its position), has an invalid agent name, or repeats an agent. Without `SHEPOD_CORE_TOKENS`, it knows no agent.
- **The configuration repository:** the core stops at startup when its address is not `https://` or holds credentials or parameters, when the branch is not a valid name, and when the branch or the token is given without the address. The token goes only to the `git` program, in its environment, and only to the host of the address: a redirection is refused. It never goes to an agent, a log or an error.
- An unreachable Postgres does not stop the core: it retries every 5 seconds and logs only the error code.
- Without `SHEPOD_CORE_TOKEN` or `SHEPOD_CLAUDE_OAUTH_TOKEN`, the agent starts but stays not ready: `/readyz` answers 503 and names the variable.
- **The Claude token** is given only to Claude's process, as `CLAUDE_CODE_OAUTH_TOKEN`: the commands that Claude runs may see it. The agent removes it from the answers, tool lines and errors it sends.
- **The agent's other variables** are passed on to Claude, except Shepod's own and those that would change the account or send the token elsewhere: every `ANTHROPIC_*` but the choice of a model (`ANTHROPIC_MODEL`…), `CLAUDE_CODE_USE_*` (Bedrock, Vertex…), `CLAUDE_CODE_OAUTH_*`, `CLAUDE_CODE_HOST_*` and a few more, listed in `packages/agent/src/drivers/claude-environment.ts`. `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` is always `1`, whatever you set: work left in the background would be lost at the end of the turn. `CLAUDE_CONFIG_DIR`, if set, is where Claude keeps the sessions.
- **Proxy and certificate variables are passed on to Claude too:** `HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS` and `NODE_TLS_REJECT_UNAUTHORIZED`. With Docker Compose, add them to the agent's service. Never set the last one to `0`: it turns off the check of the server that receives the token.
- The core compares the token in constant time against every token of `SHEPOD_CORE_TOKENS`. It refuses an agent with a wrong name, a contract version other than the current or the previous one, or a second live instance of the same agent.
- **The sign-in page** exchanges `SHEPOD_FRONT_TOKEN` for a session cookie, valid 30 days, signed with the token: no session is stored, so a restart of the core signs nobody out, and changing the token signs everybody out. The cookie is `HttpOnly`, `SameSite=Strict` and `Secure`: browsers keep it only over HTTPS, or over HTTP on `localhost` and `127.0.0.1`. Behind a reverse proxy, keep the `Host` header of the request (nginx: `proxy_set_header Host $host;`), since the core refuses a write whose `Origin` names another host.
- The values remain visible to whoever can inspect the container (`docker inspect`, the pod's spec, `/proc/1/environ`): protect access to Docker or to the cluster.

## Endpoints

| Port | Server | Endpoints                                                                                                                                                           |
| ---- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8080 | core   | `GET /livez`, `GET /readyz`, `POST`, `GET` and `DELETE /api/session`, `GET /api/agents`, the configuration's and the conversations' routes below, and the front end |
| 8081 | core   | the agents' WebSocket, authenticated by `Authorization: Bearer <core token>`, then a `hello` message                                                                |
| 8082 | agent  | `GET /livez`, `GET /readyz`, and `GET /status` with the agent's core token; `/status` reports the last refusal                                                      |

The configuration's routes, on port 8080, all read-only:

| Route                                  | Answer                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /api/configuration`               | the repository, the version in use, the last check, and each agent with its profile, skill folders and error        |
| `POST /api/configuration/check`        | checks the repository now, and answers once done: `new_version`, `unchanged` or `failed`, with the configuration    |
| `GET /api/configuration/agents/<name>` | what this agent receives with each message: settings, `SOUL.md`, skills, sub-agents; 404 when it has nothing usable |

The conversations' routes, on port 8080:

| Route                                | Answer                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `GET /api/conversations`             | the 500 most recently active conversations, newest first                                 |
| `POST /api/conversations`            | 201 with the conversation; body: `agent` and `text`, the first message                   |
| `GET /api/conversations/<id>`        | the conversation                                                                         |
| `POST /api/conversations/<id>/turns` | 202; body: `text`, the message, which waits for the turns before it                      |
| `POST /api/conversations/<id>/stop`  | 202, even when that turn is not running; body: `turnId`                                  |
| `GET /api/conversations/<id>/events` | the events as server-sent events: the past ones after `Last-Event-ID`, then the new ones |

- They answer 400 to an invalid body or id, 404 for an unknown conversation or agent, 409 with a `code` when the agent cannot take the message (`agent_offline`, `agent_not_ready`, `agent_needs_update`, `agent_not_configured`), and 503 while Postgres is unavailable. A message answered with 400, 404 or 409 is not stored.
- The body of a request to `/api/conversations*` is limited to about 121 kB, enough for a message of 20,000 characters however JSON writes them; a longer body is answered 413. The other routes accept 100 kB.
- The event stream sends a comment every 15 seconds, so that no proxy closes it, and asks nginx not to buffer it (`X-Accel-Buffering: no`). The core ends it at shutdown, when Postgres fails during the replay, and for a browser more than 1 MiB late: the browser reconnects from the last event it received.
- `/livez`, `/readyz`, the front end's files and the sign-in (`POST /api/session`) need no session; every other `/api` route answers 401 without the session cookie. Every write (`POST`, `DELETE`…) answers 403 unless its `Origin` header names the host it was sent to.
- `/livez` answers while the process is alive. An agent's `/livez` never depends on the core.
- `/readyz` answers 200 when the server is ready. The core's turns 503 with `shutting_down` during a graceful shutdown (SIGTERM), and with `database_unavailable` when Postgres does not answer a `SELECT 1` within 2 seconds (Terminus' TypeORM ping check), for example while the core is still connecting. An agent's answers 503 with the list of what it misses, such as its token.
