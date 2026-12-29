# AGENTS.md

This file provides guidance to coding agents (Codex, Claude Code and others) working in this repository. `CLAUDE.md` only imports it, so that every agent reads the same rules.

## What Shepod is

A self-hosted harness for coding agents. A **core** holds the conversations and serves a **front end**. Each **agent** (worker) runs in its own container, VM or VPS, and runs the turns with the Claude SDK or `codex app-server`. The V1 design is the reference for any decision: [docs/specs/2026-12-18-v1-scope-design.md](docs/specs/2026-12-18-v1-scope-design.md). Its "Milestone order", "Open questions" and "Left to the builder" sections say what is planned and what is still undecided.

The design of the application, its screens and how they look, is here: [Shepod — agents hub](https://claude.ai/code/artifact/a580fa55-fdf7-4548-badc-bd18dee0a6a5). The front end follows it.

The project is public and open source. Every file, code string, comment and commit message is in **English**.

## Commands

Requirements: Node 24 or later, and pnpm through corepack (`corepack enable pnpm`). The pnpm version is pinned by `packageManager`.

```bash
pnpm install
pnpm check     # lint, module boundaries, dedupe, typecheck, tests, build: must pass before a commit (needs Docker)
pnpm format    # eslint --fix (import order and fixable rules), then prettier --write
pnpm --filter @jbwittner/shepod-core schemas   # writes schemas/ again from the zod schemas; then pnpm format
pnpm --filter @jbwittner/shepod-core test                                          # one module's tests
pnpm --filter @jbwittner/shepod-core exec vitest run test/agents/registry/accept.test.ts -t "second instance"   # one file, one test
```

- **Prettier formats more than TypeScript:** it also formats Markdown, YAML (the compose files), JSON, HTML and Svelte, and `pnpm lint` (`prettier --check`, then `eslint`) fails on a misaligned Markdown table. Run `pnpm format` after editing those files.

The CI (`.github/workflows/ci.yml`) runs on every pull request, on every push to `main`, every day at 3:07 Paris time, and by hand on `main` ("Run workflow"). Only the last two publish. It has five jobs:

- `plan` names the versions of the commit. Before a publication, it looks for both images and both npm packages on the registries (`scripts/find-unpublished.ts`): when all are there, the other jobs are skipped; an error of a registry fails the run;
- `verify` runs gitleaks and `pnpm check`, then installs the packed npm packages and starts `shepod-agent` from them;
- `providers` runs the two `check:*` scripts of the agent, with the real Claude Code and the real Codex;
- `deployment` builds the images, starts them with `deploy/compose/compose.yaml`, and scans them: a critical vulnerability that has a fix fails it;
- `publish` runs after the others, and fails when one of them failed. On a pull request, it is a dry run of the npm packages. On a push to `main`, it is skipped. Every day or by hand, it pushes the images as `main-<UTC commit date>-<sha>` (sortable, for Renovate) and publishes the npm packages to the GitHub npm registry as `<version>-main-<sha>`.
- A new push cancels the checks in progress of the same branch, on `main` too, but never a daily or manual run: these run one at a time, and the next one waits.

There is only one long-lived branch, `main`, and every change goes through a pull request to it. Actions are pinned by SHA, with the version in a comment, and images by digest; `renovate.json` renews both.

To run the project, see [docs/installation.md](docs/installation.md) and [docs/development.md](docs/development.md):

- Docker Compose in `deploy/compose/`: run `./init-secrets.sh demo` first;
- or from sources: `pnpm dev` starts Postgres in Docker (`compose.dev.yaml`), then the core, an agent named `demo` and the front end with Node; `pnpm dev:db`, `dev:core`, `dev:agent` and `dev:front` start one piece each. The core and the agent load `packages/<module>/dev.env`, created from `dev.env.example` when missing.

## Architecture

Four modules live in `packages/`. Each one may someday move to its own repository, so the dependencies between them are restricted:

| Module   | May depend on      | Role                                                                                        |
| -------- | ------------------ | ------------------------------------------------------------------------------------------- |
| `common` | nothing (zod only) | what the others share: both contracts, JSON logs, HTTP status codes; must stay browser-safe |
| `core`   | `common`           | NestJS server: API on 8080, agents' WebSocket on 8081, Postgres; serves the front end       |
| `agent`  | `common`           | NestJS worker: opens the WebSocket to the core, HTTP API on 8082                            |
| `front`  | `common`           | static SvelteKit SPA (Svelte 5 runes, Tailwind 4), served by the core                       |

- **Boundaries are checked:** `scripts/check-modules.ts` holds the allowed-dependency table, and every new module must be declared there. A module imports another only by its package name (`workspace:*`). A deep or relative import into another module fails the TypeScript _build_ (`rootDir`), not the typecheck.
- **No build needed between modules:** each package exports a `source` condition pointing to `src/*.ts`. Vitest, Vite, `node --conditions=source` (the `dev` scripts) and the front's `tsconfig` (`customConditions`) all resolve it. `tsconfig.build.json` clears it, so the build compiles against `dist/`.
- **`common` holds both contracts, apart:** `src/agent-protocol/` (core ↔ agent: WebSocket messages, agent HTTP API, contract version) and `src/front-api/` (core ↔ front: JSON bodies, SSE events), plus `src/log/` and `src/http-status.ts`. One entry point exports it all.
  - The front end imports `common` too, so nothing in it may import `node:` or load Nest: `JsonLogger` matches Nest's `LoggerService` by shape instead of importing it.
  - A fact both contracts need (the agent name format, the `/livez` value) is defined once and imported by the other folder. The core still translates agent events into front-end events.
- **The core ↔ agent contract is committed** in `packages/common/contracts/`, one file per version, and a test compares it with the code. After a change, raise `PROTOCOL_VERSION` if that version is on `main` already, then run `pnpm --filter @jbwittner/shepod-common contract` and `pnpm format`. A check written in code (`refine`) does not show in it.
- **Shared values live in `common`:** paths, the `Bearer ` prefix and `Authorization` header, close codes, HTTP status codes and enum values (`AgentState`, `ReadyStatus`…) are exported by `common` and used by every side, never retyped.
- **Contracts are code-first zod:** a schema is the single source of truth. Each schema has bounds (`.max()`) and is a strict object, and types are inferred from it. The design plans to generate OpenAPI documents from these schemas with zod-openapi, as `openapi.yaml` files committed and checked by `pnpm check`; that is not implemented yet.
- **Core ↔ agent connection:**
  - the agent opens the WebSocket with `Authorization: Bearer <SHEPOD_CORE_TOKEN>`, then sends a `hello`;
  - the core finds the agent from the token: it compares the token in constant time against every token it knows;
  - the core rejects the agent with the close codes of `CloseCode`: wrong agent name, contract version other than the current or the previous one (`isSupportedProtocolVersion`), or a second live instance of the same agent (`instanceId`);
  - the agent's `/status` is authenticated with the same token, and reports the last rejection reason.
- **Turns survive a lost connection and a restart of the core** ([design](docs/specs/2026-12-26-turns-resume-design.md)):
  - `TurnOutbox` (agent) numbers the events and keeps them until their `turn_ack`; `AgentTurns` (core) follows the turns, connected or not. The `hello` and the `welcome` name the turns that go on;
  - **never acknowledge an event before it is stored,** and never store one without its number in the same transaction: the agent forgets what is acknowledged;
  - `TextBatcher` joins whole pieces only, and gives the number of the last one: a piece cut in two would be lost or doubled by a resend;
  - the core answers a `hello` only once it has read the unfinished turns, and its shutdown fails, starts and stops no turn;
  - a turn is never run again by itself: only one that its agent certainly never received (same `instanceId`, less than 15 minutes, never named) goes back in the queue. `test/app/resume-turns.test.ts` (core) proves the whole with a real Postgres and a real WebSocket.
- **Folders in `core` and `agent`:** `main.ts`, `index.ts` and the root module (`core.module.ts`, `agent.module.ts`) stay at the root of `src/`; the rest goes in a folder by role:
  - `api/`: HTTP controllers, guards and filters, and what only they use (`shutdown-state.ts`);
  - `config/`: environment variables, secrets and what is read from them;
  - `database/` (core): the TypeORM module, the connector and the Postgres health check;
  - `agents/` (core): the agents' registry, their WebSocket server and the turns given to them; `core-connection/` (agent): the WebSocket to the core and the `hello`;
  - `configuration/` (core): the Git repository of the profiles and skills, its validation, and the version in use; its TypeORM store is in `database/`;
  - `attachments/` (core): the files of the messages, their type, their name and the limit of the transfers; the TypeORM store is in `database/`;
  - `conversations/` (core): the rules of the conversations, the store's interface and the event stream; the TypeORM store is in `database/`;
  - `lifecycle/` (agent): the end of the process, on a signal or after an error that nobody caught;
  - `profile/` (agent): the profile and the skills installed on the agent's disk;
  - `turns/` (agent): the `AgentDriver` interface, the `TurnRunner` and the `QuestionDesk`, common to every provider; `drivers/` (agent): one driver per provider, `claude*.ts` and `codex*.ts`;
  - `deletion/` (agent): the removal of a conversation from the agent's disk; `agent-deletions.ts` in `agents/` (core) asks for it;
  - `changes/` (agent): what changed in the folder of a conversation; `agent-changes.ts` in `agents/` (core) asks for it;
  - logs and HTTP status codes come from the `common` module.
- **Configuration and secrets:**
  - configuration and secrets both come from environment variables (`SHEPOD_*`; table in [docs/configuration.md](docs/configuration.md)). Secrets are **never files**, with two exceptions: the agents' tokens, below, and the ChatGPT login, which Codex keeps on the agent's disk;
  - the secrets are read once at startup, then removed from the process's environment (`delete process.env[…]` in `main.ts`), so that no child process inherits them. On Linux, a command run by the same user can still read them in `/proc/<pid>/environ`: never promise that an agent cannot read its own `SHEPOD_CORE_TOKEN` or Claude token. They stay out of `CoreConfig` and `AgentConfig`, in each module's `config/secrets.ts`, and no error message quotes their value;
  - the core knows its agents from `SHEPOD_CORE_TOKENS` (`<agent>=<token>` entries) or from the file that `SHEPOD_CORE_TOKENS_FILE` names, never both. The file is read again at each connection of an agent (`AgentRegistry.authenticate`), so that adding an agent does not restart the core; when it cannot be read, the last tokens stay. Any other change of a secret needs a restart.
- **Provider of an agent** ([docs/configuration.md](docs/configuration.md#provider-and-model)):
  - the provider and the default model come from the agent's variables only, `SHEPOD_PROVIDER` and `SHEPOD_MODEL`, both required: never from a profile, and never from a default in the code. The providers accepted are `claude-code` and `codex`;
  - `listMissingRequirements()` (agent) checks them, the provider's credential, and that no other provider's credential is there (`config/credentials.ts`), since the agent's commands could read it. It only tests that a login file exists, and never reads it;
  - what it lists makes `/readyz` answer 503, never stops the process, and reaches the core within seconds (`agent_update`). A wrong profile leaves `/readyz` at 200: the core refuses the messages;
  - the core offers the models of the provider that the agent announced, and sends the one chosen for a message in `turn_start`.
- **Profiles and skills** ([docs/profiles.md](docs/profiles.md)):
  - `examples/agents-config/` is the repository that users copy: a test of `readConfiguration` checks it, and a change of the format updates it;
  - the core alone reads the repository and holds its token, which goes only to `git`'s environment; an agent gets its own profile and skills in a `configuration` message, when it connects and when they change, and nothing about the others; a `turn_start` only names the configuration;
  - the agent installs them in `~/.shepod/profile/`, where they stay; `ConfigurationSender` (core) leaves out the contents that `ProfileStore` (agent) holds, and both keep those of the last configuration only;
  - the sub-agents travel as fields, and each driver writes them in its provider's format (`claude-subagents.ts`, `codex-subagent-files.ts`): a limit such as `tools` must never be lost on the way;
  - `schemas/` holds the JSON Schemas of `shepod.yaml` and `profile.yaml`, for the editors. They are generated: never edit them, and write them again after a change of the zod schemas (`schemas` command). A test compares them with the code;
  - a turn fails when Claude Code does not announce an installed skill or sub-agent (`claude-components.ts`);
  - an agent whose configuration is wrong takes no message: never fall back to the default settings, which would lose its limits in silence.
  - no setting limits what an agent may do in its container: `permissions` was removed ([why](docs/specs/2026-12-27-read-only-design.md)), and a profile that still has it is refused, whatever its value. The core still sends `permissions: all` to an agent whose contract is older than `NO_PERMISSIONS_PROTOCOL_VERSION`, which requires it;
- **Changes of an agent** ([design](docs/specs/2026-12-27-agent-changes-design.md)):
  - reading them **must run no program that the repository names**. Git therefore never touches a file with the repository's own configuration, only through `withBorrowedRepository`; options that turn things off are not enough, since they leave the `clean` filters;
  - the core stores and logs nothing of them, and the agent masks its tokens before it cuts a text;
  - the largest answer must stay under the 1 MiB that the core accepts: a longer one closes the agent's connection.
- **Deletion of a conversation** ([design](docs/specs/2026-12-27-manage-conversations-design.md)):
  - an agent deletes only the conversation that the core names, and **never looks for "orphan" folders**: an empty or restored database would wipe its disk;
  - the core removes the history and adds a line to `pending_deletions` in one transaction. Only the agent's `done` removes this line, which is sent again until then;
  - the sessions of both providers are removed (`SessionKeeper`), since an agent may have changed provider;
  - the page never says that nothing will be lost: what could not be read is named, never counted as clean.
- **Questions to the user:** a driver asks through the `QuestionDesk` of its turn, which sends the question, holds the time limit (`SHEPOD_QUESTION_TIMEOUT`) and gives back the reply, the end of the wait or the stop. With `0`, the driver gets no way to ask, and Claude is not offered the tool.
- **Details of a command** ([design](docs/specs/2026-12-27-command-details-design.md)): the `details` of `tool_started` and `tool_finished`, for `Bash` and `command` only.
  - a driver masks its tokens and `SHEPOD_CORE_TOKEN` in the whole text, and cuts it afterwards (`command-details.ts`). Another secret may be in it: never promise the contrary;
  - `CoreConnection.send` removes them for a core that does not know them, and `TurnOutbox` when too much waits: they must never cost a turn;
  - the core never puts them in the event stream: only `GET /api/conversations/<id>/commands/<number>` gives them;
- **Files of a message** ([design](docs/specs/2026-12-27-attachments-design.md)):
  - never on the WebSocket: the browser sends them to `/api/attachments`, and the agent downloads them on the port of its WebSocket, only for its own conversations;
  - **a file is never trusted:** the core finds its type in its first bytes, and lets a browser show PNG, JPEG, GIF and WebP only; the agent makes a safe name itself, and checks the size and the SHA-256;
  - the bytes are read by `AttachmentStore` only, piece by piece, and a few files at a time (`TransferLimit`): the core has 512 MB, and `pg` holds what it reads several times over. An event holds only their description;
  - a turn whose file cannot be had fails before the model is asked: never run it without its files in silence;
  - the image limits of `attachment-text.ts` protect the conversation: an image that the API refuses would make every later message fail;
- **Claude driver** (`packages/agent/src/drivers/`):
  - the Claude token goes from `SHEPOD_CLAUDE_OAUTH_TOKEN` to `config/secrets.ts`, `main.ts`, the driver, then only to the environment of Claude's process. It never goes to the core, a log or an error: `TokenRedactor` removes it from every event;
  - `claudeEnvironment()` chooses the variables passed on to Claude. It removes those that would change the account or send the token elsewhere, but the proxy and certificate variables are passed on (`HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`);
  - **tests never call the SDK:** they give the driver a fake `query` and `getSessionInfo`, and replay the exchanges of `test/recordings/`. The owner supplies the token for a new recording, which goes through a redaction function; the SDK's version in the catalog is the one that was recorded;
  - an agent loads the `.claude/` at the root of the conversation's folder (`settingSources: ["project"]`), whose settings can steal the token: the owner accepts it, to keep the skills and sub-agents found there. Never remove it before the worktrees, where only the repositories of `trustedRepositories` will load theirs ([design](docs/specs/2026-12-22-agent-provider-design.md#the-trusted-repositories)), and never write that Shepod prevents a theft: the container only limits it to one agent;
  - `canUseTool` (`claude-questions.ts`) allows nothing but `AskUserQuestion`, and only once the user has replied; it refuses everything else, such as the few dangerous commands for which Claude Code asks despite `bypassPermissions`. The SDK warns that `canUseTool` will not be invoked (`CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`): this is false for a question, so ignore it;
  - after a change of the SDK's version, `claude-options.ts`, `claude-profile.ts`, `claude-questions.ts`, `claude-commands.ts`, `claude-messages.ts`, `claude-answer.ts` or `question-desk.ts`, run `pnpm --filter @jbwittner/shepod-agent check:questions`, which asks questions, runs commands and starts sub-agents with the real Claude Code and a fake API, without a token. The model must not be called during the wait;
  - after a change of the SDK's version, `claude.ts` or `attachment-text.ts`, run `pnpm --filter @jbwittner/shepod-agent check:attachments`, which gives an image to the real Claude Code with a fake API, without a token;
- **Codex driver** (`packages/agent/src/drivers/codex*.ts`; [design](docs/specs/2026-12-22-agent-provider-design.md#codexs-process)):
  - `CodexSession` alone owns the Codex process, its login and its renewal, and **alone says whether a turn may start**: never add another check elsewhere;
  - it starts Codex only once it holds `DiskLock` (`~/.shepod/agent.lock`), whose path never goes through a link: two Codex on one disk would lose the login;
  - never stop Codex during a renewal, which would lose the login. Codex also renews at its start, before it answers `initialize`: a start is given up only when the login is far from its end. This is why the shutdown (`CodexSession.prepareClose`, `endTurns`, then `CodexSession.close`) may take up to 94 seconds, and why whatever stops the agent waits 110 (`compose.yaml`, `docs/installation.md`);
  - `codex-settings.ts` imposes the settings, and every working folder is `untrusted`: no variable of the agent nor repository may change where the requests or the tokens go;
  - Codex reads `~/.codex/config.toml` at its start, and again at each start or resumption of a thread. Shepod therefore writes it again before each of them, with the `SOUL.md` (`CodexPass.restoreSettings`), with no `await` before the request. A command of the agent can still change it in between, and add an MCP server: never promise that it cannot. The addresses of the requests and the provider (`openai_base_url`, `chatgpt_base_url`, `model_provider`) are arguments, which win over this file; no other setting was tried;
  - no token, claim or login file goes to a log, an event or an error. No test or script starts Codex with the real `HOME`, nor holds a made-up token as such. A script starts the real Codex only through `createLocalStartCodex`, which refuses any address outside this machine;
  - a setting of a profile that Codex cannot apply yet is refused, never ignored (`unsupportedSetting`, in `common`);
  - `SOUL.md` goes in `~/.codex/AGENTS.md`, which Shepod owns while a repository configures the agent; the skills are given before each turn, which fails when Codex did not load one (`codex-skills.ts`); `maxTurns` is counted from the usage that ends each step (`codex-step-limit.ts`);
  - Codex stops no sub-agent with its agent, nor its commands: `RunningTurn` interrupts and cleans each one, at any depth, when the turn is stopped and when it ends (`codex-subagents.ts` knows them). The sub-agents are in the `config` of the thread, which Codex reads only when it loads it: when they changed, the driver waits until Codex has unloaded it (`unloadThread`). Never put a `features` object in this `config`: it would replace every feature that `codex-settings.ts` forces;
  - after a change of the version of `@openai/codex`, of any file of `drivers/` not named `claude*.ts`, or of `disk-lock.ts`, `question-desk.ts` or `turn-runner.ts`, run `pnpm --filter @jbwittner/shepod-agent check:codex`, which runs the real Codex with a fake ChatGPT, without a login. A new version also goes in [docs/installation.md](docs/installation.md#installed-with-npm).
- **The steps of a sub-agent** ([design](docs/specs/2026-12-27-subagent-work-design.md)): a driver gives them with `parentToolUseId`, the tool that shows the sub-agent, and never for a sub-agent of a sub-agent, which is one step. They never go through the text of the agent, which may be in the middle of a token. `SubagentSteps` (`turns/`) alone bounds them: a sub-agent must never stop a turn.
- **Quotas** ([design](docs/specs/2026-12-27-quotas-design.md)): each driver gives its readings to `onQuota`, apart from the turns, which a quota never fails nor delays. The account is a fingerprint (`account-fingerprint.ts`), which never goes to a log, an error or the front end.
- **Any driver may fail in any way:** the `TurnRunner` gives the single final event. It bounds the driver's time only after a stop or a final event: a turn itself has no time limit.
- **Health checks:** `/livez` (process alive) and `/readyz` (ready) on the core and on each agent. An agent's `/livez` must never depend on the core or the WebSocket.
- **Deployment:**
  - one `Dockerfile` with `core` and `agent` targets, which share a build stage that runs `pnpm deploy`;
  - the agent image is a contract that users extend with `FROM`: user `node` (uid 1000), `HOME=/home/node` as the agent's disk, port 8082, entry point `shepod-agent`;
  - the worker can also be installed with npm in another image or on a VM.

## Secrets, and what an agent never does alone

- **Secrets are never displayed nor committed:** no `auth.json`, token, or value from a `.env` file (`deploy/compose/.env`). The fixed development values of `compose.dev.yaml` and the `dev.env.example` files are the only exception: they protect nothing.
  - Copy one only when a plan asks for it, and only into a folder git ignores, such as `.codex-home*`.
  - Every transcript or result that gets committed goes through the plan's redaction function.
  - Before a commit, `git status --short` must list no `.env` or `dev.env` file (only `dev.env.example`) and nothing under `.codex-home*`, `work/`, `.dev/` or `deploy/compose/secrets/` (the last two hold older file secrets).
- **An agent stops and asks the owner** before:
  - logging in to ChatGPT or Claude (`codex login`, `claude setup-token`): the owner does it;
  - rewriting git history (force push, rebase of a pushed branch);
  - pushing to `main`: every change goes through a pull request.

## Coding rules (mandatory)

These rules were set by the project owner and apply to every change.

### 1. Test-driven development, always

- No production code without a failing test first. The cycle is always the same:
  - **red**: write the test, run it, and see it fail for the expected reason (the behavior is missing, not a typo or a broken import);
  - **green**: write the simplest code that makes it pass;
  - **refactor**: improve the code while the tests stay green.
- A bug fix starts with a test that reproduces the bug and fails.
- When reporting work, say that each test was seen failing before the code was written, then passing.
- Exceptions, checked instead by `pnpm check` or a real run (for example `docker compose up`):
  - configuration (`package.json`, `tsconfig`, `eslint.config.ts`, `.prettierrc.json`, Dockerfile, compose);
  - documentation;
  - `main.ts` files, which only wire the pieces together.

### 2. One test file per tested method, outside `src/`

- Each module has a `test/` folder that mirrors `src/`. Each source file has a folder there, with one `<method>.test.ts` file per tested method, named exactly like the method. That file holds only that method's tests, in one `describe("<Class>.<method>")`.
- An exported function counts as a method.
- An HTTP route counts as a method: its tests go in `test/app/get-livez.test.ts`, for example.
- Private methods and non-exported functions get no test file: they are tested through the public methods that call them.
- Code shared by tests goes in the module's `test/helpers.ts`.

```
src/agents/registry.ts                  ← class AgentRegistry
test/agents/registry/authenticate.test.ts
test/agents/registry/accept.test.ts
test/helpers.ts
```

- The scripts of `scripts/` that have tests follow the same rule, in `scripts/test/` (`pnpm test:scripts`, part of `pnpm check`).
- SvelteKit's files stay in `packages/front/src/routes/`; the front's tests follow the same rule in `packages/front/test/`.

### 3. Code a human reads easily

- **Names say what things are:**
  - no abbreviations: `response`, not `res`;
  - booleans read as a question: `isShuttingDown`, `hasToken`;
- **A non-trivial condition gets a name:** store it in a variable before the `if`, so that the `if` reads as a sentence.
- **A single `return`, at the end of the method:** no early return, no guard clause.
  - Store the result in a variable and choose it with `if` / `else if` / `else`.
  - This holds for route handlers and callbacks too; a `void` method has no `return` at all.
  - A `throw` that refuses an invalid input is allowed anywhere: it is not a return. The normal path still ends with the single `return`.
- **Always braces, one statement per line:** never `if (x) return;` on one line.
- **Types are always explicit, and never `any`** (enforced by ESLint and TypeScript):
  - every parameter and every return type is declared, on functions, methods and named arrow functions (`explicit-function-return-type`; TypeScript's `strict` rejects an untyped parameter);
  - a `let` without a value declares its type (a `no-restricted-syntax` rule of `eslint.config.ts`);
  - a variable initialized with a value may let TypeScript infer its type (`const registry = new AgentRegistry(dir);`), except a module-level object built from other values, which is typed too: `const DEMO_HELLO: Hello = { … }`;
  - inline callbacks typed by their context, such as `list.map((agent) => agent.name)`, need no annotation;
  - no `any` anywhere, `spikes/` included: use `unknown` and check the value with a zod schema.
- **No language tricks when a plain form exists:** no `??=`, no `&&` used to trigger an action, no long `.filter().map().reduce()` chains.
- **No magic numbers or strings.** A value that carries meaning becomes a named constant defined once:
  - numbers: close codes, delays, ports, sizes;
  - file names, header names, `Bearer `, environment variable names;
  - contract values (`"online"`, `"ready"`): taken from the zod schemas (`AgentSummarySchema.shape.state.enum`), never retyped.

  Exceptions:
  - messages for humans written once: logs, errors, front-end labels;
  - expected values in tests;
  - `0`, `1` and `""` when their meaning is obvious.

### 4. Comments, and long methods rather than fragmented ones

- **Every method and function has a `/** … */` comment, exported or private, of at most two lines.** It says:
  - what the method does for its caller;
  - what it returns in edge cases.

  It never restates the name. There are no `@param` or `@returns` tags; any detail goes in the sentence. If two lines are not enough, either the method does too much, or the explanation belongs in the spec or the README.

- **Comments inside a body explain why, not what,** in at most two lines.
- **Exported classes, types and constants** are commented too.
- **Test names are the documentation of the tests;** the functions of `test/helpers.ts` are commented.
- **Prefer one longer method that reads top to bottom** to small functions the reader must jump between. Extract a part only when:
  - it has a meaning of its own that deserves a name;
  - or it is used in several places.

```ts
/**
 * Lists by name what this agent misses to work, for /readyz and /status; empty when ready.
 * The home folder is checked on each call, so that a volume mounted after startup is picked up.
 */
function listMissingRequirements(): string[] {
```

### 5. No complicated ternary

A ternary is allowed only when it meets all four conditions:

- it has one condition, without `&&` or `||`;
- both branches are plain values: a constant, a variable or a string, never a function call or a built object;
- it is not nested;
- it fits on one line.

Otherwise, use `if`/`else` and a result variable (rule 3: one `return`, at the end). No conditional spread such as `...(x ? { x } : {})`. In Svelte templates, use `{#if}` instead.

```ts
const unit = agentCount === 1 ? "agent" : "agents"; // allowed
```

## Conventions

- **Keep the `dev.env.example` files up to date:** a change that adds, renames or removes an environment variable of the core or the agent updates `packages/core/dev.env.example` or `packages/agent/dev.env.example` in the same commit, as well as `docs/configuration.md`.
- Logs are one JSON object per line on stdout (`log` and `JsonLogger` from `common`). Both servers shut down gracefully on SIGTERM; the core's `/readyz` turns 503 during shutdown.
- Code is written so it can be tested without a network:
  - `CoreModule.register(options)` and `AgentModule.register(options)` build the root module from values; tests start the real application on port 0 with `startCore` and `startAgent` (`test/helpers.ts`);
  - the exception: the core's Postgres tests start a real Postgres with Testcontainers, so `pnpm check` needs Docker;
  - `main.ts` only wires the pieces together;
  - WebSocket tests start a real server on port 0 (the agent's tests use a fake core);
  - the front end's logic lives in `src/lib/` as plain TypeScript, tested with Vitest; the Svelte components only display it.
- Lint rules worth knowing (`eslint.config.ts`, one file for every module):
  - typescript-eslint's `strictTypeChecked` rules read the types: a promise is awaited or marked `void` (`no-floating-promises`), no `any` reaches a value (`no-unsafe-*`), no needless condition or assertion;
  - `.ts` extensions are required in relative and `#lib/*` imports (`#lib/core-state.ts`), which do not resolve extensions; Node's modules are imported as `node:…`;
  - `curly`, `no-nested-ternary` and `logical-assignment-operators` check rules 3 and 5; imports are sorted by `simple-import-sort`;
  - `no-explicit-any`, `explicit-function-return-type`, `no-non-null-assertion`, `consistent-type-imports`;
  - typescript-eslint needs the JavaScript API of TypeScript 6: the root installs it (`catalog:front`), while the modules build with TypeScript 7;
  - TypeScript runs with `erasableSyntaxOnly`, except in `core` and `agent`, which use NestJS decorators (`experimentalDecorators`, `emitDecoratorMetadata`). Everywhere, there are no parameter properties (fields are declared and assigned in the constructor) and no enums;
  - `consistent-type-imports` is off in `core/src` and `agent/src`: a class Nest injects must be a value import, or its metadata is erased and injection fails.
- Library versions are declared only in the `pnpm-workspace.yaml` catalog (`catalogMode: strict`); a module writes `catalog:`. The front and the root use TypeScript 6 (`catalog:front`) because svelte-check and typescript-eslint need it.
