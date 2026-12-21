# Configuration

## Environment variables

Everything is an environment variable, secrets included: Shepod reads no secret file. In development, the core and the agent load them from `packages/core/dev.env` and `packages/agent/dev.env`, created from the `dev.env.example` next to them (see [Getting started to develop](development.md#the-devenv-files)).

| Variable            | Module | Default                          | Meaning                                                  |
| ------------------- | ------ | -------------------------------- | -------------------------------------------------------- |
| `SHEPOD_HTTP_PORT`  | both   | `8080` / `8082`                  | front end and API (core), status API (agent)             |
| `SHEPOD_AGENT_PORT` | core   | `8081`                           | agents' WebSocket                                        |
| `SHEPOD_STATIC_DIR` | core   | none (`/app/front` in the image) | built front end; without it the core serves the API only |
| `SHEPOD_AGENT_NAME` | agent  | required                         | the agent's name, the same as its token file in the core |
| `SHEPOD_CORE_URL`   | agent  | `ws://localhost:8081`            | the core's WebSocket                                     |

With Docker Compose, `compose.yaml` also reads `SHEPOD_HTTP_PORT` (the core's host port), `SHEPOD_IMAGE_PREFIX` (the registry and owner of the images, `ghcr.io/jbwittner` by default: the images are `<prefix>/shepod-core` and `<prefix>/shepod-agent`) and `SHEPOD_VERSION` (their tag, `dev` by default, the tag of the images built from sources).

## Secrets

| Variable              | Read by | Content                                                                               |
| --------------------- | ------- | ------------------------------------------------------------------------------------- |
| `SHEPOD_DATABASE_URL` | core    | the Postgres connection URL, password included: `postgres://` or `postgresql://`      |
| `SHEPOD_CORE_TOKENS`  | core    | each agent's token, as `<agent>=<token>` entries separated by commas, spaces or lines |
| `SHEPOD_CORE_TOKEN`   | agent   | this agent's token, the same value as its entry in the core's `SHEPOD_CORE_TOKENS`    |

- **Read once at startup**, then removed from the process's environment, so that no child process (an SDK's shell, a tool) inherits them. Changing a secret or adding an agent needs a restart.
- The core stops at once, with an error that names the variable and never quotes its value, when `SHEPOD_DATABASE_URL` is missing or not a Postgres URL, or when an entry of `SHEPOD_CORE_TOKENS` is malformed (named by its position), has an invalid agent name, or repeats an agent. Without `SHEPOD_CORE_TOKENS`, it knows no agent.
- An unreachable Postgres does not stop the core: it retries every 5 seconds and logs only the error code.
- Without `SHEPOD_CORE_TOKEN`, the agent starts but stays not ready: `/readyz` answers 503 and names the variable.
- The core compares the token in constant time against every token of `SHEPOD_CORE_TOKENS`. It refuses an agent with a wrong name, a contract version other than the current or the previous one, or a second live instance of the same agent.
- The values remain visible to whoever can inspect the container (`docker inspect`, the pod's spec, `/proc/1/environ`): protect access to Docker or to the cluster.

## Endpoints

| Port | Server | Endpoints                                                                                                      |
| ---- | ------ | -------------------------------------------------------------------------------------------------------------- |
| 8080 | core   | `GET /livez`, `GET /readyz`, `GET /api/agents`, and the front end                                              |
| 8081 | core   | the agents' WebSocket, authenticated by `Authorization: Bearer <core token>`, then a `hello` message           |
| 8082 | agent  | `GET /livez`, `GET /readyz`, and `GET /status` with the agent's core token; `/status` reports the last refusal |

- `/livez` answers while the process is alive. An agent's `/livez` never depends on the core.
- `/readyz` answers 200 when the server is ready. The core's turns 503 with `shutting_down` during a graceful shutdown (SIGTERM), and with `database_unavailable` when Postgres does not answer a `SELECT 1` within 2 seconds (Terminus' TypeORM ping check), for example while the core is still connecting. An agent's answers 503 with the list of what it misses, such as its token.
