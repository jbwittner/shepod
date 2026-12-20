# Configuration

## Environment variables

Environment variables carry names, paths and ports only; secrets are always files.

| Variable             | Module | Default                          | Meaning                                                            |
| -------------------- | ------ | -------------------------------- | ------------------------------------------------------------------ |
| `SHEPOD_SECRETS_DIR` | both   | `/run/secrets`                   | secrets folder: `core_tokens/<agent>` (core), `core_token` (agent) |
| `SHEPOD_HTTP_PORT`   | both   | `8080` / `8082`                  | front end and API (core), status API (agent)                       |
| `SHEPOD_AGENT_PORT`  | core   | `8081`                           | agents' WebSocket                                                  |
| `SHEPOD_STATIC_DIR`  | core   | none (`/app/front` in the image) | built front end; without it the core serves the API only           |
| `SHEPOD_AGENT_NAME`  | agent  | required                         | the agent's name, the same as its token file in the core           |
| `SHEPOD_CORE_URL`    | agent  | `ws://localhost:8081`            | the core's WebSocket                                               |

With Docker Compose, `compose.yaml` also reads `SHEPOD_HTTP_PORT` (the core's host port), `SHEPOD_IMAGE_PREFIX` and `SHEPOD_VERSION` (the images' name and tag).

## Secrets

Secrets are files under `SHEPOD_SECRETS_DIR`, never environment variables. They are reread on each use, so a secret mounted after startup is picked up without a restart.

| File                  | Read by | Content                                                    |
| --------------------- | ------- | ---------------------------------------------------------- |
| `database_url`        | core    | the Postgres connection URL, password included             |
| `core_tokens/<agent>` | core    | one file per agent: the token that agent must present      |
| `core_token`          | agent   | this agent's token, the same value as in the core's folder |

The core opens a connection with `database_url` on each `/readyz`, so a rotated URL needs no restart. It never logs the URL, which holds the password.

The core compares the token in constant time against `core_tokens/<agent>`, rereading those files on each connection. It refuses an agent with a wrong name, a contract version other than the current or the previous one, or a second live instance of the same agent.

## Endpoints

| Port | Server | Endpoints                                                                                                      |
| ---- | ------ | -------------------------------------------------------------------------------------------------------------- |
| 8080 | core   | `GET /livez`, `GET /readyz`, `GET /api/agents`, and the front end                                              |
| 8081 | core   | the agents' WebSocket, authenticated by `Authorization: Bearer <core token>`, then a `hello` message           |
| 8082 | agent  | `GET /livez`, `GET /readyz`, and `GET /status` with the agent's core token; `/status` reports the last refusal |

- `/livez` answers while the process is alive. An agent's `/livez` never depends on the core.
- `/readyz` answers 200 when the server is ready. The core's turns 503 with `shutting_down` during a graceful shutdown (SIGTERM), and with `database_unavailable` when Postgres does not answer a `SELECT 1` within 2 seconds or `database_url` is missing. An agent's answers 503 with the list of what it misses, such as its token.
