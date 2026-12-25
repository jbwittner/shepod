# The first Codex agent: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an agent with `SHEPOD_PROVIDER=codex` logs in to ChatGPT once, then runs conversations: text, tools, stop, resume, and questions with their card.

**Architecture:** one `codex app-server` process serves the whole agent, behind a lock on its disk. `CodexSession` owns this process, the account and the renewal of the login, and alone decides when a turn may start. `CodexDriver` turns one conversation's events into Shepod's. The core refuses early what Codex cannot apply yet, with the same function as the agent.

**Tech Stack:** `@openai/codex` 0.179.0 (`app-server`, JSON-RPC on stdio), `node:sqlite` for the lock, zod, NestJS, SvelteKit.

**Spec:** [2026-12-22-agent-provider-design.md](../specs/2026-12-22-agent-provider-design.md), step 3, first part; [2026-12-23-questions-design.md](../specs/2026-12-23-questions-design.md), "Codex (to come)". Evidence: [results of the prototype](../../spikes/codex-app-server/RESULTS.md).

## Global Constraints

- The code goes on its own branch, `feat/codex-agent`, and its own pull request, from `main` once this plan is merged, or stacked on `docs/codex-agent-plan` until then.
- Every rule of `AGENTS.md`: a failing test first, one test file per method, one `return` at the end, a comment of two lines at most on every function, no magic value. `pnpm check` passes at the end of every task.
- **No test, script or check ever starts Codex with the real `HOME`,** reads `~/.codex`, or uses a real login: only made-up tokens, in a temporary folder. The unit tests never start Codex.
- **Stop and ask the owner** before a real `codex login`, a turn on their quota, or reading the lifetime of their token. The prototype's renewal scenario is never run again.
- `@openai/codex` stays at 0.179.0, the version of the prototype. Code of `spikes/` is copied and adapted, never imported.
- **A made-up token is never written as such in a file:** tests and scripts build it from pieces at run time, as `spikes/codex-app-server/login-file.ts` does. The CI scans the whole history for secrets, and a pushed branch is not rewritten.
- No token, claim, login file, `turn/moderationMetadata` or content of a conversation in a log or an error. Only `exp` is read from the access token.
- No environment variable of the agent can change where Codex sends its requests or its tokens. What the tests replace is an option of a constructor.
- `PROTOCOL_VERSION` stays 5.
- **`codex` is accepted by `SHEPOD_PROVIDER` only from Task 9:** before, a Codex agent would run Claude's driver.
- Nothing about the phone layout.

## Review Focus

- A new login, or a renewal, while a question without a time limit keeps a turn open: the other conversations never hang without a word (Task 4).
- A build that prints nothing for an hour: the turn goes on, since silence is not a lost network (Task 5).
- An answer sent as the turn ends: refused, never shown as given (Task 6).
- A token renewed in the middle of an answer, or cut between two pieces of text: neither the old nor the new one is shown (Task 3).
- A question with more choices, or longer ones, than the contract takes: it still reaches the user, who answers in words (Task 6).

## Decisions of this plan

Not in the design, or different from it. All are the builder's calls.

- **One owner of "may a turn start":** unconfirmed account, renewal, restart after a new login. A held turn stops at once when asked.
- **A held turn waits 5 minutes at most,** then fails and says why.
- **A renewal does not wait for ever for a quiet moment:** 10 minutes before the expiry it is asked even while turns run, and their interruptions wait for its end. The design only asks for it between turns. Tried on December 24 with made-up tokens and a fake login server, while the model answered, while a command ran, and still in progress at the next request: the turn ended well each time.
- **`CODEX_HOME` is refused** on a Codex agent: `codex login` would follow it, and the agent would not.
- **`~/.codex/config.toml` belongs to Shepod,** which writes it at each start. A file that it did not write is renamed `config.toml.before-shepod`.
- **`item/tool/requestUserInput` is refused** like every request of Codex to its client: its feature is off, and `isSecret` only exists there.

## Out of scope

`SOUL.md`, the skills, the sub-agents, `maxTurns` and `read-only`: each is refused by its name. `trustedRepositories`, the deletion of a session, the `openai` provider.

---

### Task 1: A home of its own in development, and the lock of the disk

**Files:**

- Create: `scripts/dev-agent.ts`, `packages/agent/src/config/disk-lock.ts`
- Modify: `package.json` (`dev:agent`), `docs/development.md`, `packages/agent/dev.env.example`
- Test: `packages/agent/test/config/disk-lock/tryLock.test.ts`

**Interfaces:**

- Produces:
  - `pnpm dev:agent` runs the agent with `HOME=<your home>/.shepod-dev/<SHEPOD_AGENT_NAME, or demo>`, created if missing, and without `CODEX_HOME`. Only the agent's process gets this home, not pnpm.
  - `class DiskLock { constructor(home: string); tryLock(): boolean; release(): void }` on `<home>/.shepod/agent.lock`.

- [ ] **Step 1: Write the failing tests of `tryLock`:** true on a free disk, and true again for the holder; false for a second `DiskLock` on the same home; true once the first is released; true after another **process** that held it was killed with SIGKILL; false, without an exception, when the folder cannot be written.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.** `node:sqlite`: `new DatabaseSync(path, { timeout: 0 })`, then `PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE`, kept open. Tried on December 24 between two containers on one Docker volume: refused at once, and free again after a SIGKILL.
- [ ] **Step 3: Write `dev-agent.ts`** and simplify `docs/development.md`: the commands no longer set `HOME`. Say that the sessions of an agent that ran in your own home stay there.
- [ ] **Step 4: Run it** with `SHEPOD_AGENT_NAME=plan-b` on free ports, without a core: its `sessions/` or `.shepod/` appears in `~/.shepod-dev/plan-b`. Delete this folder afterwards. Never stop the owner's own `pnpm dev`.
- [ ] **Step 5: Run `pnpm check`, then commit** — `feat: give the development agent its own home, and lock an agent's disk`

---

### Task 2: Codex's process

**Files:**

- Create: `packages/agent/src/drivers/{codex-rpc,codex-process,codex-settings}.ts`
- Modify: `packages/agent/package.json` (`"@openai/codex": "catalog:"`), `packages/agent/test/helpers.ts`
- Test: `packages/agent/test/drivers/codex-rpc/{request,onNotification}.test.ts`, `packages/agent/test/drivers/codex-process/startCodex.test.ts`, `packages/agent/test/drivers/codex-settings/{codexEnvironment,codexArguments,writeCodexConfig}.test.ts`

**Interfaces:**

- Consumes: `rpc.ts` and `codex.ts` of the spike, to adapt.
- Produces:
  - `class CodexClient`: `request(method: string, params: unknown, timeoutMs?: number): Promise<unknown>`, `notify(method: string): void`, `onNotification(listener: (method: string, params: unknown) => void): void`. Every request **from** Codex is refused with a JSON-RPC error. `class CodexRequestError extends Error { code: number; method: string }`.
  - `type CodexProcess = { client: CodexClient; ended: Promise<void>; close(): Promise<void> }`. `close()` closes the input, waits `CODEX_EXIT_TIMEOUT_MS = 10_000`, then kills the group.
  - `type StartCodex = (home: string) => Promise<CodexProcess>`; `createStartCodex(options: { environment: NodeJS.ProcessEnv; settings?: Record<string, string>; extraEnvironment?: Record<string, string> }): StartCodex`. The last two are for `check:codex` only, and `main.ts` never gives them: `settings` comes after the forced ones, `extraEnvironment` after the filter, for the address of a fake login server (`CODEX_REFRESH_TOKEN_URL_OVERRIDE`).
  - `codexEnvironment(environment, home)`: without any variable that starts with `CODEX_`, `OPENAI_`, `ANTHROPIC_`, `SHEPOD_` or `CLAUDE_CODE_`, and with this `HOME`. The proxy and certificate variables stay.
  - `codexArguments(settings?): string[]`, `writeCodexConfig(home: string): void`.
  - `fakeAppServer()` in `test/helpers.ts`: a `StartCodex` in memory, which replays a transcript or answers each method with a function, and records what it receives.

The forced settings, exactly:

```toml
cli_auth_credentials_store = "file"
forced_login_method = "chatgpt"
model_provider = "openai"
chatgpt_base_url = "https://chatgpt.com/backend-api"
notify = []
agents.enabled = false
features.goals = false
features.apps = false
features.plugins = false
features.image_generation = false
features.skill_mcp_dependency_install = false
skills.bundled.enabled = false
features.omit_skill_descriptions = false
```

`features.sleep_tool` is **not** changed (owner's decision). `openai_base_url` and the other addresses that Codex knows are not in this list: only `~/.codex/config.toml` could set them, and `writeCodexConfig` replaces it before each start of Codex.

- [ ] **Step 1: Write the failing tests of the client:** an answer cut in several chunks; a text that holds U+2028 stays one line; a line that is not JSON is ignored, and logged once without its content; a refused request rejects with its code; a request without an answer rejects after its time; every pending request rejects when the process ends; `item/commandExecution/requestApproval` and `item/tool/requestUserInput` get an error.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the process and its settings,** with a small Node program in place of `codex`: `initialize` with `experimentalApi: true`, then `initialized`; its environment has none of the removed variables; `close()` ends it, also when it ignores the end of its input; the config file has the first two settings and `# Written by Shepod at each start.`; another file is renamed, once, and never overwritten.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.** The command is found with `createRequire(import.meta.url).resolve("@openai/codex/bin/codex.js")` and run by `process.execPath`, never from the `PATH`. If the `exports` of the package forbid this path, resolve its `package.json`.
- [ ] **Step 5: Run `pnpm check`, then commit** — `feat: start codex app-server with settings that nothing on the disk can change`

---

### Task 3: The login file and the redaction

**Files:**

- Create: `packages/agent/src/drivers/codex-login.ts`
- Modify: `packages/agent/src/drivers/{token-redactor,claude}.ts`
- Test: `packages/agent/test/drivers/codex-login/{readLogin,watchLogin}.test.ts`, `packages/agent/test/drivers/token-redactor/*.test.ts`

**Interfaces:**

- Produces:
  - `readLogin(home: string): CodexLogin | undefined`, with `CodexLogin = { id: string; tokens: string[]; expiresAt: number | undefined }`. `id` is a SHA-256 of the file: it says whether the login changed. Undefined without a readable file. No error quotes the file.
  - `watchLogin(home: string, onChange: () => void): () => void`: watches the folder `.codex`, created if missing with mode 0700, never the file; also looks every 5 s, since some volumes give no event.
  - `new TokenRedactor(tokens: () => readonly string[])`; `push`, `release`, `flush` and `redact` as today. Claude gives a function that returns its token.

- [ ] **Step 1: Write the failing tests of the login:** the three tokens and `exp`; a file with an API key gives no `expiresAt`; a truncated file gives undefined, and nothing of it in a log; a **replaced** file calls `onChange`; a file that appears after the start too.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the redactor.** All of today's tests stay, with one token. Then, with three made-up JWTs:
  - each token cut at any place between two `push` never shows;
  - a token that the function gives only from the second `push` is masked from then on;
  - a JWT that nobody declared (`eyJ….eyJ….…`) is masked too, also cut between two `push`;
  - the header that all JWTs share, alone, is not masked: the base64url of `{"alg":"RS256","typ":"JWT"}` stays in a text;
  - a long text without a token, such as 10,000 letters of base64, comes out whole after `flush`, and what is held back never exceeds the longest token plus 16,384 characters.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.**
- [ ] **Step 5: Run `pnpm check` and `check:questions`,** since Claude's redaction changed, then commit — `feat: hide the tokens of a login that changes`

---

### Task 4: The session: account, renewal, and when a turn may start

The most delicate part of the plan. Everything that holds a turn is here, and nowhere else.

**Files:**

- Create: `packages/agent/src/drivers/codex-session.ts`
- Modify: `packages/common/src/agent-protocol/agent-messages.ts` (exports `type AgentModel = z.infer<typeof AgentModelSchema>`)
- Test: `packages/agent/test/drivers/codex-session/{start,enter,missing,settled,close}.test.ts`

**Interfaces:**

- Consumes: `DiskLock`, `StartCodex`, `readLogin`, `watchLogin`.
- Produces:

```ts
class CodexSession {
  constructor(options: { home: string; lock: DiskLock; startCodex: StartCodex });
  /** Takes the lock, starts Codex and asks for the account; never rejects, and tries again by itself. */
  start(): void;
  /** What the agent misses, from the last answer; called at each /readyz. */
  missing(): string[];
  /** The models of the account; undefined before the first confirmed one. */
  models(): AgentModel[] | undefined;
  /** The tokens in use and the former ones, for the redaction. */
  tokens(): readonly string[];
  /** Waits until a turn may start; rejects with what the user must read. */
  enter(signal: AbortSignal): Promise<CodexPass>;
  /** Resolves when nothing would be lost by an interruption: at once, except around a renewal. */
  settled(): Promise<void>;
  /** The login was refused during a turn: asks for the account again. */
  refused(): void;
  close(): Promise<void>;
}
type CodexPass = { client: CodexClient; ended: Promise<void>; leave(): void };
```

What `missing()` gives, each at most `MISSING_ITEM_MAX_LENGTH` characters, which a test checks:

| State                                                         | Item                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| the lock is taken                                             | `disk already in use by another instance of this agent`                        |
| no `auth.json`                                                | `ChatGPT login: run "codex login --device-auth" in this agent`                 |
| `account/read` gives another type                             | `ChatGPT login in place of the API key: run "codex login --device-auth"`       |
| `account: null` although `auth.json` is there                 | `new ChatGPT login, the last one was refused: run "codex login --device-auth"` |
| Codex ended three times in a minute                           | `codex does not start: see the logs of this agent`                             |
| `auth.json` is there, `account/read` not answered or in error | nothing: an error is not a missing login                                       |

Times: `LOCK_RETRY_MS = 5_000`, `ACCOUNT_TIMEOUT_MS = 20_000`, `HOLD_TIMEOUT_MS = 300_000`, `RENEWAL_TIMEOUT_MS = 50_000`, `RENEWAL_RETRY_MS = 600_000`, `RENEW_WHEN_IDLE_MS` 30 min before the expiry, `RENEW_ANYWAY_MS` 10 min before.

- [ ] **Step 1: Write the failing tests of the start and the account,** with fake timers and the fake `app-server`:
  - nothing is written in `.codex`, and Codex is not started, before the lock is held; the lock freed later, the agent becomes ready without a restart;
  - each line of the table above;
  - no login, then an `auth.json`: ready without a restart of the agent;
  - `enter` without a confirmed account asks once more, then rejects with `Codex could not check the ChatGPT account. Try again when the network is back.`;
  - `models()` keeps, from every page of `model/list`, the models that are not hidden and whose name `isModelOf("codex", …)` accepts, with the efforts that `Effort` has. With the prototype's list, `ultra` and `persistent` disappear, and `AgentUpdateSchema` accepts the result.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the restart:** `auth.json` changes without being asked: the turns that entered go on, the new ones wait; after the last `leave()`, Codex restarts and they enter with the new account; a held turn whose signal is aborted leaves at once; after `HOLD_TIMEOUT_MS`, it rejects with `Codex waits for the turns in progress to end before it uses the new login. Answer or stop them, then try again.`; Codex that ends by itself resolves `ended` and is started again.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.**
- [ ] **Step 5: Write the failing tests of the renewal:**
  - 30 minutes before the expiry and no turn running: a write is tried in `.codex`, then `account/read { refreshToken: true }` is sent, and new turns wait for its answer;
  - a turn runs: nothing until its end, or until 10 minutes before the expiry, when it is asked anyway;
  - the write fails: the renewal is not asked, and one error is logged;
  - the file did not change after the answer: logged, asked again after `RENEWAL_RETRY_MS`, never in a loop. A token that lives less than 30 minutes is not renewed more often than that;
  - the change of `auth.json` that it asked for does not restart Codex;
  - `settled()` waits for a renewal in progress. With less than 5 minutes left, when Codex may be renewing by itself, it first asks for the renewal, then waits. 50 s at most in both cases; otherwise it resolves at once;
  - `close()` waits for `settled()`, then closes Codex, then frees the lock, in this order.
- [ ] **Step 6: Run them, see them fail, implement, see them pass.**
- [ ] **Step 7: Run `pnpm check`, then commit** — `feat: keep the ChatGPT session of a Codex agent alive`

---

### Task 5: Conversations

**Files:**

- Create: `packages/common/src/agent-protocol/provider-support.ts`, `packages/agent/src/drivers/{codex,codex-events,codex-threads}.ts`, `packages/agent/test/recordings/codex/` (copied from `spikes/codex-app-server/transcripts/`, already redacted)
- Modify: `packages/agent/src/turns/agent-driver.ts`, `packages/agent/src/drivers/claude.ts`
- Test: `packages/common/test/agent-protocol/provider-support/unsupportedSetting.test.ts`, `packages/agent/test/drivers/codex/{runTurn,close}.test.ts`, `packages/agent/test/drivers/codex-events/receive.test.ts`, `packages/agent/test/drivers/codex-threads/{read,write}.test.ts`

**Interfaces:**

- Consumes: `CodexSession`, `TokenRedactor`.
- Produces:
  - `unsupportedSetting(provider: AgentProviderValue, configuration: Pick<TurnConfiguration, "settings" | "soul" | "subagents" | "files">): string | undefined`: the first of `` `permissions: read-only` ``, `` `maxTurns` ``, `` `SOUL.md` ``, `the skills`, `the sub-agents`. Never one for `claude-code`.
  - `AgentDriver.close(): Promise<void>`, after which it runs no turn. Claude's does nothing.
  - `class CodexDriver implements AgentDriver { constructor(options: { session: CodexSession; home: string }) }`.
  - `class CodexThreads`: `read(conversationId)` and `write(conversationId, { threadId, instructionsDigest? })`, one file per conversation, `<home>/.shepod/codex/<conversationId>.json`, replaced by a rename.
  - `class CodexEvents { receive(method: string, params: unknown): AgentEvent[] }`: one per turn; ignores the other threads and turns.

At each turn: `enter`, `thread/resume` (with `excludeTurns: true`) or `thread/start`, the folder's `AGENTS.md` if it changed, `turn/start` with `model`, and `effort` when there is a profile. Both thread requests carry `cwd`, `model`, `approvalPolicy: "never"`, `sandbox: "danger-full-access"` and `config: { projects: { "<folder>": { trust_level: "untrusted" } } }`.

- [ ] **Step 1: Write the failing tests of the events,** from the recordings: `turns-full-turn` gives the text, one tool started and finished, `model_used` and `completed`; `turns-parallel-threads` never mixes two conversations. Then, one by one:
  - names of the tools: `command`, `patch`, `web_search`, `<server>.<tool>`, or the tool's own; `isError` from `status`, `exitCode` or `success`;
  - two messages of the agent in a row are separated by an empty line;
  - an event that comes before the answer to `turn/start` is not lost;
  - an unknown method or item changes nothing, and `turn/moderationMetadata` is not logged.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the conversation:**
  - the second turn resumes the thread, also after a restart of the agent; `untrusted` names the exact folder both times;
  - `hasHistory` without a known thread, or `no rollout found for thread id`: `context_lost`, then a new thread. A known thread is resumed even without `hasHistory`, as after a first turn that was stopped; if it is not found then, a new thread without `context_lost`. Any other refusal of `thread/resume` fails the turn and keeps the thread;
  - `AGENTS.md` of the folder is sent with `thread/inject_items`, as a `user` item cut at 40,000 characters; not again while it is the same, also after a restart; again when it changes, and in a new thread;
  - an effort that `models()` does not list for this model fails the turn: `The model gpt-6.3-astra does not take the effort max.` A model that is not in the list is left to Codex, which refuses an unknown one;
  - a model of another provider fails it too, before any request (`isModelOfAnother`);
  - a turn whose own `profile` is `read-only`, or has `maxTurns` or a `soul`, fails before any request, with `Codex agents cannot apply <setting> yet.` `ProfileStore` checks the configuration installed now, which may have changed while the turn waited.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.**
- [ ] **Step 5: Write the failing tests of the ends:**
  - stop: `settled()`, `turn/interrupt`, `turn/completed`, `thread/backgroundTerminals/clean`, open tools closed as failed, then `stopped`. The interruption gets 6 s and the clean 3 s, within the runner's 10 s;
  - a stop before `turn/start` is answered interrupts the turn once its id is known;
  - the clean is refused: the turn fails with `A command of this turn may still run in the agent.` The same clean follows a normal end;
  - the runner gave the turn up: the next turn of this conversation waits for the end of the former one, 60 s at most, then fails and says so. Another conversation does not wait;
  - `unauthorized`: `ChatGPT refused the login of this agent: run "codex login --device-auth" in it.`, and `session.refused()` is called. Any other failure gives Codex's message, redacted;
  - 120 s after the first `error` with `willRetry: true`: `Codex lost the network.`, after an interruption. Another such error does not start the delay again: test one every 10 s. Any other event of the turn cancels it, and **an hour of silence without such an error ends nothing**;
  - Codex ends: every turn in progress fails with `Codex stopped, turn lost.`, and the next turn works;
  - a token in the text, a tool's summary or an error is masked; the pass is always given back, whatever the end.
- [ ] **Step 6: Run them, see them fail, implement, see them pass.**
- [ ] **Step 7: Run `pnpm check`, then commit** — `feat: run conversations with Codex`

---

### Task 6: The questions of Codex

**Files:**

- Create: `packages/agent/src/drivers/codex-questions.ts`
- Modify: `packages/agent/src/turns/{question-desk,agent-driver,turn-runner}.ts`, `packages/agent/src/drivers/{codex,codex-events}.ts`
- Test: `packages/agent/test/turns/question-desk/{ask,answer,close}.test.ts`, `packages/agent/test/drivers/codex-questions/{readQuestions,answerText}.test.ts`, `packages/agent/test/drivers/codex/runTurn.test.ts`

**Interfaces:**

- Consumes: a question of Codex is an `item/completed` of an `agentMessage` with `questions: { title: string; options: string[] | null }[]` and its `text`, without a delta.
- Produces:
  - `ask(questions, signal, deliver?: (reply: QuestionReply) => Promise<void>)`, on the desk and on `DriverTurn`. With `deliver`, the desk reports `answered` only once it resolved, and `cancelled` if it rejects. Without it, as today. The core already turns `cancelled` into a refusal of the answer: neither it nor the contract changes.
  - `readQuestions(item): Question[]` and `answerText(item, reply): string`.

- [ ] **Step 1: Write the failing tests of the desk:** the time stops when the answer arrives, and a second answer is ignored meanwhile; `deliver` resolves: `answered`; it rejects: `cancelled`, and the next question opens; the desk is closed during `deliver`: `cancelled`, once, whatever `deliver` gives later.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.** Claude's questions do not change: its tests stay as they are.
- [ ] **Step 3: Write the failing tests of the texts:**
  - `{ title: "Red or blue?", options: ["red", "blue"] }` gives one question with two choices, an empty `header` and `description`;
  - `options: null` gives a question without a choice;
  - more than 4 questions, more than 10 choices, or a text that the contract refuses: one question without a choice, whose text is the item's `text`, cut. `QuestionSchema` accepts every result;
  - the answers are `Red or blue?: red`, one line per question, or the user's own words. `answerText` takes the labels of the **original** item, not those shown, which may be cut or masked.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.**
- [ ] **Step 5: Write the failing tests of the turn:**
  - the answer is sent with `turn/steer` and `expectedTurnId`; text and tools that come while the question is open are given at once;
  - `turn/steer` refused, or the turn completed first: the question closes as `cancelled`, and the turn ends as Codex said;
  - end of the wait: `timed_out`, then `turn/steer` with `Nobody answered. Decide by yourself, and say what you chose.` Its refusal changes nothing;
  - a token in a title, a choice or the text of a question is masked before `ask`, which does not pass through the events of `runTurn`;
  - a second question while one is open: its text is in the conversation at once, and its card opens when the first closes;
  - time `0`: the text of the question is in the conversation, and the same `turn/steer` leaves at once.
- [ ] **Step 6: Run them, see them fail, implement, see them pass.**
- [ ] **Step 7: Run `pnpm check` and `check:questions`, then commit** — `feat: let Codex ask questions, and report an answer once it is delivered`

---

### Task 7: What Codex cannot apply yet, and its models

**Files:**

- Create: `examples/agents-config/profiles/codex-developer/profile.yaml`
- Modify: `packages/core/src/agents/{agent-turns,registry}.ts`, `packages/agent/src/profile/profile-store.ts`, `packages/agent/src/core-connection/connection.ts`, `packages/agent/src/main.ts`, `examples/agents-config/{shepod.yaml,README.md}`, `docs/profiles.md`
- Test: `packages/core/test/agents/agent-turns/configurationOf.test.ts`, `packages/core/test/agents/registry/accept.test.ts`, `packages/agent/test/profile/profile-store/prepare.test.ts`, `packages/agent/test/core-connection/connection/announce.test.ts` (in place of `announceMissing.test.ts`)

**Interfaces:**

- Consumes: `unsupportedSetting` (Task 5), `CodexSession.models()` (Task 4).
- Produces:
  - The core says the same words as the driver: `Codex agents cannot apply <setting> yet.`
  - `new ProfileStore(home, writeSubagents, provider)`: `prepare()` throws these words, so that the turn fails and `/readyz` stays at 200.
  - `CoreConnection.announce(missing: string[], models: AgentModel[] | undefined)` replaces `announceMissing`. It also sends the models again after each welcome.

- [ ] **Step 1: Write the failing tests of the refusals:** each setting alone on a `codex` agent; none of them on `claude-code`; only `description`, `effort` and `permissions: all`: accepted; an agent that never connected: accepted. `GET /api/agents` gives the same words as `configurationError`.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the models:** sent after the welcome, once, then only when they change; a new `hello` of the same provider keeps the last list, and one of another provider empties it.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.**
- [ ] **Step 5: Add the example:** `codex-developer` has a `description`, `effort: medium` and `permissions: all`, and `shepod.yaml` gives it to an agent `codex`, without skills. The test of the examples also checks that `unsupportedSetting("codex", …)` finds nothing in it. `docs/profiles.md` gets a table of what each provider applies.
- [ ] **Step 6: Run `pnpm check`, then commit** — `feat: refuse by name the settings that Codex cannot apply yet, and offer its models`

---

### Task 8: Front end

**Files:**

- Create: `packages/front/src/lib/turn-status.ts`
- Modify: `packages/front/src/lib/model-choice.ts`, `packages/front/src/lib/components/{TurnView,ConversationPanel}.svelte`, `docs/interface.md`
- Test: `packages/front/test/turn-status/turnStatus.test.ts`, `packages/front/test/model-choice/modelWarning.test.ts`, `packages/front/test/conversation-view/openQuestion.test.ts`

**Interfaces:**

- Produces:
  - `turnStatus(agent: string | undefined, provider: AgentProviderValue | undefined, isAsking: boolean): string`: `demo is working…`, `demo waits for your answer`, or, for Codex, `demo is working, and waits for your answer`.
  - `modelWarning(selected: string, recorded: string | undefined, agent): string | undefined`: for a Codex agent, when the model is not the one that the conversation used: `Codex may replace the history with a summary when the model changes.`

- [ ] **Step 1: Write the failing tests** of both functions. `openQuestion` still finds the question when text and tools follow it: this one should pass at once, and only pins the present behavior; say so in the report.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.** The warning shows beside the selector, and never in a new conversation.
- [ ] **Step 3: See it in a browser** at 1280 pixels, in both themes, with a fake agent: a card open while text and tools arrive above it, the end of the wait, a refused answer whose text stays in the message bar, the warning. Ports of its own, never 8080 to 8082 nor 18080 to 18082.
- [ ] **Step 4: Run `pnpm check`, then commit** — `feat: show that Codex goes on while its question is open`

---

### Task 9: A Codex agent that starts, and stops

**Files:**

- Modify: `packages/agent/src/config/{config,requirements,credentials}.ts`, `packages/agent/src/main.ts`, `Dockerfile`, `deploy/compose/{compose.yaml,init-secrets.sh}`, `packages/agent/dev.env.example`, `docs/{configuration,installation}.md`, `README.md`
- Test: `packages/agent/test/config/{config/readProvider,credentials/listForeignCredentials,requirements/listMissingRequirements}.test.ts`

**Interfaces:**

- Consumes: everything above.
- Produces: `AVAILABLE_PROVIDERS` with `codex`; `listMissingRequirements(config, secrets, home, driverMissing: string[])`.

- [ ] **Step 1: Write the failing tests:**

| `SHEPOD_PROVIDER=codex`, with everything else right | `listMissingRequirements` gives                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| nothing more                                        | what the session misses, and nothing about the Claude token                          |
| `SHEPOD_CLAUDE_OAUTH_TOKEN` set                     | `variable SHEPOD_CLAUDE_OAUTH_TOKEN to remove: another provider's credential`        |
| `<home>/.claude/.credentials.json` exists           | `file ~/.claude/.credentials.json to remove: a Claude Code login`; gone once deleted |
| `CODEX_HOME` set                                    | `variable CODEX_HOME to remove: the login must stay in ~/.codex`                     |
| `SHEPOD_MODEL=claude-opus-5-6`, or missing          | `variable SHEPOD_MODEL: a full name, such as gpt-6.3-astra`                          |

- [ ] **Step 2: Run them, see them fail, implement, see them pass.** The results for `claude-code` do not change.
- [ ] **Step 3: Wire `main.ts`:** the provider chooses the driver; without one, a driver whose `runTurn` throws, since the runner refuses the turns before. The session starts after the HTTP API. At shutdown: `connection.stop()`, `runner.stopAll()`, `driver.close()`, `app.close()`. `SHUTDOWN_TIMEOUT_MS = 75_000`, more than the 50 s of a renewal, the 10 s of the runner and the 10 s of Codex; an agent without a renewal in progress stops as fast as today.
- [ ] **Step 4: The image and Compose:** `/usr/local/bin/codex` links to the agent's own `@openai/codex`; `stop_grace_period: 90s` for the agents; the comment of the volume says that it holds the login of a Codex agent, and is no longer disposable; a commented example of an agent `codex`. `init-secrets.sh` no longer asks for a Claude token when the provider is `codex`.
- [ ] **Step 5: Document:** the login (`docker compose exec agent-codex codex login --device-auth`, a beta to allow first in the security settings of ChatGPT), one login per agent and never a copy, never restore `.codex` from a backup, Kubernetes (`Recreate`, one pod per volume, `terminationGracePeriodSeconds: 90`), an agent installed with npm (`npm install --global @openai/codex@0.179.0` for the login command) or run from sources (the same command with `HOME="$HOME/.shepod-dev/<agent>"`, so that your own login stays apart), about 309 MB more in the image, and that the lock was not tried on a network volume.
- [ ] **Step 6: Build the image and check it,** without a login: `codex --version` gives 0.179.0 as user `node`; `/livez` 200, `/readyz` 503 with the login to make; a second container on the same volume says that the disk is in use, and becomes the holder within 10 s after the first is killed; `docker stop` takes less than 15 s.
- [ ] **Step 7: Run `pnpm check`, then commit** — `feat: accept codex as the provider of an agent`

---

### Task 10: The check with the real Codex, the whole path, and the documentation

**Files:**

- Create: `packages/agent/scripts/check-codex.ts`, `packages/agent/scripts/fake-chatgpt.ts`
- Modify: `packages/agent/package.json` (`check:codex`), `AGENTS.md`, `docs/{architecture,development}.md`, both specs (what is delivered)

**What makes it possible without an account,** tried on December 24 with Codex 0.179.0 in a container without network: with a made-up `auth.json` that has not expired, `account/read` answers `chatgpt` when `GET <chatgpt_base_url>/wham/accounts/check` gives the following, and a turn then reaches the fake model:

```json
{
  "accounts": [
    {
      "id": "acct-made-up",
      "account_id": "acct-made-up",
      "name": "made up",
      "structure": "personal",
      "plan_type": "plus",
      "account_user_role": "account-owner",
      "is_deactivated": false,
      "workspace_backend_origin": "https://chatgpt.invalid",
      "account_routing_override": "NO_CONSTRAINT"
    }
  ],
  "default_account_id": "acct-made-up",
  "account_ordering": ["acct-made-up"]
}
```

The model's requests go to a provider of the test with `requires_openai_auth = true`; with `false`, `account/read` answers `null`. Both addresses come from the `settings` of `createStartCodex`. **Every case also sets `CODEX_REFRESH_TOKEN_URL_OVERRIDE` to a local address,** so that no made-up token ever reaches OpenAI.

- [ ] **Step 1: Write `check:codex`,** which runs the real driver with the real Codex, in a temporary home, and prints one line per case. Independent cases run at the same time; the whole takes about a minute:
  - a turn with a command, then its resume after a restart of Codex; a stop that leaves no process behind;
  - a question answered with `turn/steer`, and one whose time ends: the fake model receives both texts;
  - in an `untrusted` folder whose `.codex/config.toml` has an MCP server that writes a file: no file, and its `AGENTS.md` reaches the model once, also after a restart of Codex and a resume;
  - none of the removed variables is in the environment of a command;
  - the made-up tokens appear in no event nor log;
  - the agent killed with SIGKILL leaves no Codex behind after 30 s;
  - a renewal asked while the model answers, while a command runs, and still in progress at the next request: the turn ends well, `auth.json` changed, and the next request that follows the renewal carries the new token.
- [ ] **Step 2: Run it:** exit code 0. Break one forced setting on purpose, see it fail, and put it back.
- [ ] **Step 3: Run the whole path** with the images of this branch, a throwaway Compose project on ports of its own, never the owner's `shepod` project. The agent's image extends ours with the fake servers of `check-codex`; since no variable can redirect Codex, `dist/main.js` is edited in this image only, to give their addresses as `settings` and `extraEnvironment`:

| Case                                                   | Expected                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------- |
| no login, then a made-up `auth.json` put on the volume | "not ready" with the command, then ready in the front end without a restart |
| a message, another one, a stop, a restart of the agent | the conversation goes on, with its history                                  |
| a question answered, one left without an answer        | the card, then what was chosen or that nobody answered                      |
| a profile with `SOUL.md`                               | the message refused, with the setting's name; `/readyz` at 200              |
| a Claude Code agent beside it                          | works as before                                                             |

- [ ] **Step 4: Update `AGENTS.md`** (the folder `drivers/`, the session as the only owner of "may a turn start", the lock, `check:codex` after a change of version or of a `codex-*.ts` file), the README, the architecture, and both designs.
- [ ] **Step 5: Run `pnpm check`, `check:codex`, `check:questions` and `check:read-only`,** then commit — `docs: explain the Codex agents, and check them with the real Codex`
- [ ] **Step 6: Stop and ask the owner** for what needs their account, each on its own: a real login on a new agent and a first turn; the lifetime of their token; a second `codex login` on an agent already logged in.
