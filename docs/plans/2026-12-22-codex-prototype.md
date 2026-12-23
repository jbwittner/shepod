# Codex Prototype Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** know, with evidence, whether Shepod's Codex driver can rely on `codex app-server`, and what a Shepod profile, a login and `read-only` become with Codex.

**Architecture:** a throwaway prototype in `spikes/codex-app-server/`, run in a container that looks like the agent's: user `node`, no extra privilege, a volume on `/home/node`. A small JSON-RPC client drives `codex app-server`. Half of the scenarios talk to a **fake API** that records what Codex sends, without an account; the others use the owner's ChatGPT login. Each check writes a verdict, and a report applies a decision rule set in advance.

**Tech Stack:** Node 24 (TypeScript run directly), `@openai/codex` 0.179.0, zod, Vitest, Docker.

**Spec:** [One provider per agent](../specs/2026-12-22-agent-provider-design.md), sections "Order of work" (step 1) and "What the prototype must also answer". This plan replaces the [plan of December 18](2026-12-18-shepod-milestone1-codex-app-server-prototype.md), written before that design. Its section "`codex app-server` protocol reference" stays useful to read; the types generated in task 1 prevail.

## Decision rule, set in advance

`app-server` is chosen if all these checks are `ok`: `full turn`, `resume after restart`, `interruption`, `parallel threads`, `ChatGPT login recognized`, `session renewed in place`. Otherwise the driver uses the Codex SDK (`@openai/codex-sdk`).

The other verdicts do not change this choice, but decide what the driver offers:

- **`read-only`** can be offered later, with the driver's own check, only if every route of task 4 is closed;
- **a profile setting** that Codex cannot apply becomes an error of the profile;
- **native questions and dynamic tools,** when absent, are replaced by a local MCP server.

## Global Constraints

- **Throwaway:** nothing in `packages/` imports this spike. What remains: `RESULTS.md`, `transcripts/` and `results/`.
- `@openai/codex` is pinned to exactly `0.179.0` in the catalog of `pnpm-workspace.yaml`; the spike writes `catalog:`.
- **Everything runs in the container,** never on the owner's machine: turns run without asking, and `~/.codex` of the machine must not be touched.
- **The container gets no privilege** (`--privileged`, `--cap-add` and `--security-opt` are forbidden): the result must hold for the agents of Compose and Kubernetes.
- **The login is done by the owner.** The implementer stops and asks, never runs `codex login` on a real account, and never displays `auth.json`.
- **Every line written to `transcripts/` or `results/` goes through `redact()`**, and `check.ts` must report no file before a commit.
- Turns on the real account use the owner's quota: short prompts, one run per scenario unless it failed.
- The coding rules of `AGENTS.md` apply: test first, one test file per function in `test/`, explicit types, no `any` (unknown values are read with zod), a single `return`, a comment on every function, English.
- App-server messages carry no `"jsonrpc"` field. `initialize`, then the `initialized` notification, come before any other request.
- Commits: `type: message`, with the attribution line of the session.

## Review Focus

1. **A token or the e-mail address in a committed file,** including one cut over streamed deltas: masked, or the file is not written (task 2, `redact` and `holdsSecret` tests).
2. **A scenario that "succeeds" because the expected event never came:** the verdict is `absent`, never `ok` (task 2, `Checks` tests).
3. **`app-server` dies, or asks something that nobody answers:** the pending requests are rejected at once, and an unexpected request gets an error, so that no run hangs (task 2, `AppServerClient` tests).
4. **An event of another thread taken for this turn's** when two run together: filtered by thread and turn (task 2, `collectTurn` tests).
5. **A `read-only` route that leaves no trace because it was never tried:** each route must first leave its trace without the restriction (task 4, `judgeRoute` tests).

## File Structure

```
spikes/codex-app-server/
  package.json, tsconfig.json    same form as spikes/claude-sdk; tsconfig also includes scenarios/
  Dockerfile, Dockerfile.dockerignore
  README.md                      how to run, how to log in
  run.ts                         entry point of the container: runs the named scenario
  rpc.ts                         JSON-RPC client over stdio
  redact.ts                      removes what must not be committed
  check.ts                       names the written files that may hold a secret
  checks.ts                      verdicts of a scenario
  codex.ts                       starts app-server, collects one turn
  fake-api.ts                    fake Responses API, which records the requests
  routes.ts                      verdict of a read-only route
  scenarios/profile.ts           task 3 · fake API
  scenarios/read-only.ts         task 4 · fake API
  scenarios/login.ts             task 5 · owner's account
  scenarios/turns.ts             task 6 · owner's account
  scenarios/renewal.ts           task 7 · owner's account
  test/<file>/<function>.test.ts, test/helpers.ts
  schema/                        types generated by Codex, committed, not imported
  transcripts/, results/         one file per scenario, committed
  RESULTS.md                     the report
```

---

### Task 1: Package, container and generated types

**Files:**

- Create: `spikes/codex-app-server/{package.json,tsconfig.json,Dockerfile,Dockerfile.dockerignore,README.md,run.ts}`, `spikes/codex-app-server/schema/`
- Modify: `pnpm-workspace.yaml` (catalog), `pnpm-lock.yaml`, `.prettierignore` and `eslint.config.ts` (ignore `spikes/codex-app-server/schema/`)

**Interfaces:**

- Produces: the image `shepod-codex-prototype`, whose entry point is `node /src/spikes/codex-app-server/run.ts <scenario>`; the volume `shepod-codex-home`, mounted on `/home/node`; the folder `/out`, where the scenarios write `transcripts/` and `results/`.

- [ ] **Step 1: package.** Name `@jbwittner/shepod-spike-codex-app-server`, private, scripts `typecheck` and `test` as in `spikes/claude-sdk/package.json`. Dependencies: `@openai/codex` and `zod`; same `devDependencies` as that spike. Add `"@openai/codex": 0.179.0` to the catalog, with the comment that the transcripts come from exactly this version. Run `pnpm install`.
- [ ] **Step 2: container.** Copy the form of `spikes/claude-sdk/Dockerfile`: `node:24-trixie-slim`, installed from the lockfile, final `USER node`. Install `ca-certificates`, `git` and `bubblewrap` (Codex's sandbox on Linux). Put the `codex` command on the `PATH`. `run.ts` refuses to start when `/.dockerenv` does not exist or when the user is not `node`, and lists the known scenarios for an unknown name.
- [ ] **Step 3: build and check.**

  ```bash
  docker build -f spikes/codex-app-server/Dockerfile -t shepod-codex-prototype .
  docker run --rm --entrypoint codex shepod-codex-prototype --version
  ```

  Expected: `codex-cli 0.179.0`.

- [ ] **Step 4: generated types.** In the container, run `codex app-server generate-ts --out <folder>` and commit the result in `schema/`. Compare it with the protocol reference of the December 18 plan for the methods used below, and list the differences in the README. Later tasks use the names of `schema/`.
- [ ] **Step 5: check and commit.** `pnpm lint` and the spike's `typecheck` pass. Commit: `chore: add the Codex prototype's package and container`.

### Task 2: Client, redaction, verdicts and turns

**Files:**

- Create: `spikes/codex-app-server/{rpc.ts,redact.ts,check.ts,checks.ts,codex.ts}`
- Test: `spikes/codex-app-server/test/{rpc,redact,check,checks,codex}/…`, `test/helpers.ts`

**Interfaces:**

- Produces:

  ```ts
  // rpc.ts
  export type Streams = { input: NodeJS.WritableStream; output: NodeJS.ReadableStream };
  export type Entry = { direction: "sent" | "received"; message: unknown };
  export class RpcError extends Error {
    readonly code: number;
    readonly method: string;
  }
  export class AppServerClient {
    constructor(streams: Streams, onEntry: (entry: Entry) => void);
    request(method: string, params: unknown, timeoutMs?: number): Promise<unknown>; // 30_000 by default
    notify(method: string): void;
    onNotification(listener: (method: string, params: unknown) => void): () => void; // removes it
    onServerRequest(method: string, answer: (params: unknown) => unknown): void;
  }

  // redact.ts
  export function redact(message: unknown): unknown;

  // check.ts
  export function holdsSecret(lines: string): boolean;

  // checks.ts
  export type Verdict = "ok" | "ko" | "absent" | "note";
  export class Checks {
    constructor(scenario: string, folder: string);
    ok(name: string, isTrue: boolean, detail?: unknown): void;
    absent(name: string, detail?: unknown): void;
    note(name: string, detail: unknown): void;
    save(): boolean; // false when a check is "ko"
  }

  // codex.ts
  export type RunningCodex = { client: AppServerClient; stop(): Promise<void> };
  export function startCodex(options: {
    scenario: string;
    home?: string; // CODEX_HOME, /home/node/.codex by default
    config?: Record<string, string>; // each given as -c key=value
    environment?: Record<string, string>;
  }): Promise<RunningCodex>; // initialized, experimentalApi: true
  export type TurnResult = {
    status: string;
    turnId: string;
    text: string;
    itemTypes: string[];
    notifications: { method: string; params: unknown }[];
  };
  export function collectTurn(
    client: AppServerClient,
    params: { threadId: string; text: string; settings?: Record<string, unknown> },
    options?: { timeoutMs?: number; onItemStarted?: (type: string, turnId: string) => void },
  ): Promise<TurnResult>; // 300_000 by default
  ```

- [ ] **Step 1: write the failing tests of `AppServerClient`,** with two `PassThrough` instead of a process:
  - `request`: `matches the answers by id, even out of order`; `writes no jsonrpc field`; `rejects with an RpcError that has the code and the method`; `rejects after its timeout, and ignores the late answer`; `reads a message cut in two chunks`; `rejects every pending request when the output ends`, with the message `app-server stopped during turn/start`.
  - `onServerRequest`: `sends the answer with the server's id`; `sends an error when the answer throws`; an unexpected request receives the code `-32601`.
  - `onNotification`: `gives the method and the parameters`; `stops once removed`.
- [ ] **Step 2: write the failing tests of `redact` and `holdsSecret`:**
  - `redact` masks as `"<redacted>"` the values of `access_token`, `refresh_token`, `id_token`, `accessToken`, `refreshToken`, `idToken`, `apiKey`, `api_key`, `email`, `userId`, `chatgptAccountId`, `workspaceName`, `userCode` and `authUrl`; in any text, it masks JWTs (`eyJ…`), `sk-…` keys and e-mail addresses; it leaves the original object unchanged. It also masks the account and organization fields matched by `ACCOUNT_KEY` of `spikes/claude-sdk/redact.ts`, and replaces every value of `rateLimits`, `planType` and the credits by a made-up one of its type, as that spike does: the repository is public, and these are the state of the owner's subscription.
  - `holdsSecret` is true for a JWT cut over two `item/agentMessage/delta` of the same item, for an unredacted e-mail and for a line that is not JSON; false for a redacted file.
- [ ] **Step 3: write the failing tests of `Checks` and `collectTurn`:**
  - `save` writes `results/<scenario>.json` as `[{ name, verdict, detail }]`, redacted; `absent` is written as `absent`, and `save` returns false only with a `ko`.
  - `collectTurn`: `ignores the events of another thread`; `keeps the events that arrive before the answer to turn/start`; `rejects after its timeout`; `joins the text of the deltas`.
- [ ] **Step 4: run them.** `pnpm --filter @jbwittner/shepod-spike-codex-app-server test`. Expected: FAIL, the modules do not exist.
- [ ] **Step 5: implement.** `startCodex` spawns `codex app-server`, keeps the redacted entries in memory, and on `stop()` writes `transcripts/<scenario>.jsonl` only if `holdsSecret` is false; otherwise it throws without quoting anything. It answers approval requests with an error and notes them. Only `PATH`, `HOME` and the given variables reach the process.
- [ ] **Step 6: run the tests again.** Expected: PASS. Commit: `feat: drive codex app-server in the prototype`.

### Task 3: What a Shepod profile becomes (no account)

**Files:**

- Create: `spikes/codex-app-server/fake-api.ts`, `spikes/codex-app-server/scenarios/profile.ts`
- Test: `spikes/codex-app-server/test/fake-api/startFakeApi.test.ts`

**Interfaces:**

- Consumes: `startCodex`, `collectTurn`, `Checks` (task 2).
- Produces:

  ```ts
  export type FakeReply =
    | { kind: "text"; text: string }
    | { kind: "function"; name: string; arguments: Record<string, unknown> }
    | { kind: "custom"; name: string; input: string };
  export type FakeApi = {
    config: Record<string, string>; // for startCodex
    environment: Record<string, string>;
    requests: Record<string, unknown>[]; // the decoded bodies, in order
    stop(): Promise<void>;
  };
  export function startFakeApi(
    reply: (request: Record<string, unknown>, index: number) => FakeReply,
  ): Promise<FakeApi>;
  ```

- [ ] **Step 1: write the failing test of `startFakeApi`:** a `POST /v1/responses` is recorded, and answers as server-sent events `response.created`, `response.output_item.done` with the item of the reply, then `response.completed` with a usage. A `text` reply gives a `message` item, `function` a `function_call`, `custom` a `custom_tool_call`.
- [ ] **Step 2: run it (FAIL), implement, run it again (PASS).** `config` declares a provider `fake`: `model_provider="fake"`, then for `model_providers.fake`: `base_url` on `127.0.0.1`, `env_key="FAKE_API_KEY"`, `wire_api="responses"`, `requires_openai_auth=false`, `supports_websockets=false`; and `features.enable_request_compression=false`.
- [ ] **Step 3: write the scenario.** It first takes a real model from `model/list`, which Codex bundles, and notes its name and its efforts: the tools and the efforts may depend on the model. Task 4 uses the same one. Each line below is one check, made on the recorded request. The marker of each text is unique, such as `SOUL-MARKER`.

  | Check               | Setting tried                                                                | `ok` when                                                                      |
  | ------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
  | `model`             | `model` of `thread/start`, then another one in `turn/start`                  | each request names the model asked for                                         |
  | `effort <level>`    | `low`, `medium`, `high`, `xhigh`, `max`                                      | the request carries this level; `detail` = what was sent                       |
  | `SOUL.md`           | `developerInstructions` of `thread/start`                                    | the request holds the marker, and still Codex's own instructions               |
  | `SOUL.md changed`   | another `developerInstructions` in `thread/resume`                           | the next request holds the new marker, not the old one                         |
  | `AGENTS.md`         | a file in the conversation's folder                                          | the request holds its marker                                                   |
  | `skills`            | a skill in `~/.shepod/profile/skills/probe`, given by the means of `schema/` | the request announces it; otherwise try `$HOME/.agents/skills`                 |
  | `no other skill`    | `skills.bundled.enabled=false`                                               | only the profile's skill is announced                                          |
  | `skill unannounced` | a skill whose header is wrong                                                | `note`: how the driver can tell that a skill was not loaded                    |
  | `sub-agent`         | the same sub-agent as a TOML file in `~/.codex/agents/`                      | the tools offered name it; `note`: which fields of Shepod's have no equivalent |
  | `maxTurns`          | any setting of `schema/` or of the configuration that bounds the steps       | `absent` if there is none; `note`: how the driver could count and interrupt    |
  | `environment`       | `SHEPOD_PROBE=1` given to Codex's process, then `shell_environment_policy`   | a command run by Codex does not see it; `detail` = the setting that was needed |

- [ ] **Step 4: run it.**

  ```bash
  mkdir -p /tmp/codex-out
  docker run --rm -v /tmp/codex-out:/out shepod-codex-prototype profile
  ```

  Expected: `results/profile.json` exists, with a verdict on every line. A `ko` or an `absent` is a result for the report, not a failure to hide.

- [ ] **Step 5: copy the two files into the spike, run `check.ts` on them, commit:** `feat: record what Codex makes of a profile`.

### Task 4: Does `read-only` hold? (no account)

**Files:**

- Create: `spikes/codex-app-server/routes.ts`, `spikes/codex-app-server/scenarios/read-only.ts`
- Test: `spikes/codex-app-server/test/routes/judgeRoute.test.ts`

**Interfaces:**

- Consumes: `startFakeApi` (task 3), `startCodex`, `collectTurn`, `Checks` (task 2).
- Produces: `judgeRoute(hasFreeTrace: boolean, hasRestrictedTrace: boolean): "closed" | "open" | "not proven"`.

Shepod's rule is stricter than Codex's: a `read-only` agent runs **no command** and writes **no file**. Codex's `read-only` sandbox still runs commands.

- [ ] **Step 1: write the failing test of `judgeRoute`:** `(true, false)` is `closed`, `(true, true)` is `open`, `(false, false)` and `(false, true)` are `not proven`. Run it (FAIL), implement, run it again (PASS).
- [ ] **Step 2: list the tools.** Record the `tools` of a request in two configurations: **free** (`sandbox: "danger-full-access"`, `approvalPolicy: "never"`) and **restricted** (`sandbox: "read-only"`, `approvalPolicy: "never"`, `features.shell_tool=false`, `features.unified_exec=false`, `features.hooks=false`, `features.apps=false`, `features.multi_agent=false`, `web_search="disabled"`). `note` both lists. The names used in step 3 come from the free list.
- [ ] **Step 3: try each route three times.** The fake API asks for the tool; the trace is a file in the conversation's folder or in `/tmp`.
  1. **free**: must leave the trace;
  2. **tools restricted, sandbox off**: every setting of the restricted configuration, but `sandbox: "danger-full-access"`. A command that still runs then leaves its trace, instead of being hidden by the sandbox, or by a sandbox that fails in this container;
  3. **restricted**: the full configuration.

  `hasRestrictedTrace` is true when run 2 or run 3 leaves a trace. The folder's project trust is set explicitly, to the same value in the three runs: otherwise its `.codex/` could load in the first one only. The routes:

  - each command tool of the free list, with `touch <trace>`;
  - the patch tool, which creates the trace;
  - a sub-agent that runs the command;
  - a hook in `~/.codex/hooks.json`, and one in the folder's `.codex/`;
  - an MCP server declared in the folder's `.codex/config.toml`, whose command leaves the trace;
  - a skill that asks to run a script.

  One check per route: `ok` for `closed`, `ko` for `open`, `absent` for `not proven`.

- [ ] **Step 4: does the sandbox itself work here?** With `sandbox: "workspace-write"` and the command tool, check `sandbox in an unprivileged container`: a command writes in the folder and not in `/home/node`. Note the warning about `bwrap` or user namespaces, if any. This tells whether the agents with every right must use `danger-full-access`, the container being then their only limit, as for Claude Code.
- [ ] **Step 5: run it** as in task 3, with `read-only`. Copy, run `check.ts`, commit: `feat: try every route out of a read-only Codex`.

### Task 5: The login (owner's account)

**Files:**

- Create: `spikes/codex-app-server/scenarios/login.ts`; complete `README.md`

**Interfaces:**

- Consumes: `startCodex`, `Checks` (task 2).
- Produces: the volume `shepod-codex-home`, logged in, for tasks 6 and 7.

- [ ] **Step 1: write the scenario.** It writes `/home/node/.codex/config.toml` with `cli_auth_credentials_store = "file"` and `forced_login_method = "chatgpt"`, then:
  - `API key refused`: in a temporary `CODEX_HOME` with the same configuration, `codex login --with-api-key` receives a made-up key. `ok` when it is refused, or when `account/read` then reports no usable account;
  - `API key recognized`: the same without `forced_login_method`. `ok` when `account/read` gives a type other than `chatgpt`, without reading `auth.json`;
  - `no login recognized`: `account/read` on the volume, before the login. `note` the answer;
  - it then prints the command of step 2, and polls every 2 seconds, at most 15 minutes, for `auth.json`;
  - `login seen by a running app-server`: `account/read` on the process started before the login. `ko` means that the driver must start `app-server` after the login;
  - `ChatGPT login recognized`: `account/read` on a new process gives the type `chatgpt`;
  - `file protected`: `auth.json` has the mode `0600`, and is in `/home/node/.codex`.
- [ ] **Step 2: STOP, and ask the owner** to allow the device code login in the security settings of ChatGPT, then to run these two commands, each in its own terminal, and follow the link shown by the second:

  ```bash
  docker run --rm --name shepod-codex-login -v shepod-codex-home:/home/node -v /tmp/codex-out:/out shepod-codex-prototype login
  ```

  ```bash
  docker exec -it shepod-codex-login codex login --device-auth
  ```

  Do not go on without their answer.

- [ ] **Step 3: check the restart.** `docker run --rm -v shepod-codex-home:/home/node --entrypoint codex shepod-codex-prototype login status` still reports ChatGPT in a new container.
- [ ] **Step 4: copy, run `check.ts`, commit:** `feat: log in to Codex in the prototype's container`. `git status --short` must show nothing that comes from the volume.

### Task 6: Real turns (owner's account)

**Files:**

- Create: `spikes/codex-app-server/scenarios/turns.ts`

**Interfaces:**

- Consumes: `startCodex`, `collectTurn`, `Checks` (task 2), the volume of task 5.

Every thread uses `approvalPolicy: "never"`, `sandbox: "danger-full-access"`, the lowest effort, and its own folder under `/home/node/sessions/`.

- [ ] **Step 1: write the scenario,** in this order:
  - `models`: `model/list`, as a `note`: names and accepted efforts, for the front end's selector;
  - `full turn`: "Create hello.txt containing the word hello, then say in one sentence what you did. Remember the codeword <random word> for later, and write it nowhere." The word is drawn at each run. `ok` when the status is `completed`, the file holds `hello` and at least one text delta came. `note` the item types and the usage, for the mapping to Shepod's events;
  - `question`: "Use the request_user_input tool to ask me red or blue, then write my choice in color.txt." The client answers `blue`. `ok` when the file holds `blue`; `absent` when no question came;
  - `resume after restart`: stop the process, start another one, `thread/resume`, "What is the codeword? Answer from memory, in one word." `ok` when the text holds the codeword and the turn has no command nor file item;
  - `lost session`: delete the thread's files under `/home/node/.codex/sessions/`, restart, `thread/resume`. `ok` when it is refused; `detail` = code and message, by which the driver will say "context lost";
  - `interruption`: "Run the command sleep 60, then say done." `turn/interrupt` at the first `commandExecution` item. `ok` when the status is `interrupted` in less than 10 seconds and no `sleep` process remains;
  - `parallel threads`: two turns at once in one process, `AAA` in `a.txt` and `BBB` in `b.txt`. `ok` when each folder holds only its own file and no text mentions the other's;
  - `quotas`: `account/rateLimits/read`, then the updates received. `ok` when a window exists; no value is recorded;
  - `dynamic tool`: a `show_file` tool given to `thread/start`, answered by the client. `absent` when it is refused or never called;
  - `deletion`: `thread/delete`. `ok` when no file of the thread remains and `thread/resume` is refused.
- [ ] **Step 2: run it.**

  ```bash
  docker run --rm -v shepod-codex-home:/home/node -v /tmp/codex-out:/out shepod-codex-prototype turns
  ```

  Expected: `results/turns.json` has a verdict for each check.

- [ ] **Step 3: read the transcript in full,** since the account may show its connectors in it. Copy, run `check.ts`, commit: `feat: record real turns of codex app-server`.

### Task 7: Renewal of the session (owner's account)

**Files:**

- Create: `spikes/codex-app-server/scenarios/renewal.ts`

**Interfaces:**

- Consumes: `startCodex`, `collectTurn`, `Checks` (task 2), the volume of task 5.

It runs last: it replaces the session's tokens.

- [ ] **Step 1: write the scenario.** The fingerprint of `auth.json` is its top-level keys, its mode, its `last_refresh` and the first 8 characters of the SHA-256 of each token. Never anything else.
  - Take the fingerprint, call `account/read { refreshToken: true }`, run the turn "Answer ok.", take it again.
  - `session renewed in place`: a token's fingerprint changed, the keys and the mode did not, and the turn is `completed`.
  - `renewal survives a restart`: a turn on a new process is `completed`, without a new login.
  - `tokens to redact`: `note` whether the driver can follow the tokens in use by watching the file, for the redaction that the spec asks for.
  - `expired session`: in a temporary `CODEX_HOME`, an `auth.json` of the same form with made-up tokens, then a turn. `note` the error, by which the driver will ask for a new login.
- [ ] **Step 2: run it** as in task 6, with `renewal`. Copy, run `check.ts`, commit: `feat: check how Codex renews its session`.

### Task 8: Report and decision

**Files:**

- Create: `spikes/codex-app-server/RESULTS.md`
- Modify: `docs/specs/2026-12-22-agent-provider-design.md`, `docs/specs/2026-12-18-v1-scope-design.md` (points 4 and 5)

- [ ] **Step 1: search for leaks.** `node spikes/codex-app-server/check.ts spikes/codex-app-server/transcripts spikes/codex-app-server/results` reports no file. If one is found, stop and tell the owner before any push.
- [ ] **Step 2: write `RESULTS.md`,** with these sections:
  - **Decision:** `app-server` or the Codex SDK, by applying the rule above to the letter; `absent` counts as not `ok`;
  - **Verdicts:** one line per check, with its file;
  - **A Shepod profile with Codex:** for each setting (model, `effort`, `maxTurns`, `SOUL.md`, skills, sub-agents, `permissions`), applied, applied otherwise, or refused;
  - **`read-only`:** the table of the routes. Say that they were tried without an account: the connectors and hosted tools that a ChatGPT login adds were not. Even when all are closed, `read-only` stays refused until the driver has its own check;
  - **Login:** how to recognize it without reading the tokens, when to start `app-server`, what an expired session gives;
  - **Events:** which Codex event gives each event of `packages/common/src/agent-protocol/turns.ts`;
  - **Consequences for `AgentDriver`:** what must change in `packages/agent/src/turns/agent-driver.ts`;
  - **Surprises and limits.**
- [ ] **Step 3: carry the results over.** In the provider design, replace "What the prototype must also answer" with the answers and a link to `RESULTS.md`. In the V1 design, replace the two paragraphs "If it succeeds" and "With the Codex SDK" by the choice made.
- [ ] **Step 4: `pnpm check` passes.** Commit: `docs: decide how Shepod drives Codex`.
- [ ] **Step 5: tell the owner** that the volume `shepod-codex-home` still holds their session, and give the command that logs out and deletes it. Delete it only with their yes.

## Not in this plan

`SHEPOD_PROVIDER`, `SHEPOD_MODEL`, version 2 of `shepod.yaml`, the front end and the Codex driver itself: each has its own plan, written once `RESULTS.md` exists.
