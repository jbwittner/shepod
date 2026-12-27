# Results of the Codex app-server prototype

What `codex app-server` (`@openai/codex` 0.179.0) does, and what Shepod's Codex driver must do with it. [README.md](README.md) says how to run the scenarios, and the [plan](../../docs/plans/2026-12-22-codex-prototype.md) holds the decision rule.

**How to read the evidence.** `ok` means seen; `ko` means that the opposite was seen; `absent` means not seen, or not judged; `note` is an observation without a verdict. Three sources are not equal:

| Source                                               | What it proves                                                                                          | Where                                                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Real account:** a ChatGPT login and OpenAI's model | what happens in use, on one account and one model                                                       | [login](results/login.json), [turns](results/turns.json), [question again](results/turns-partial.json), [renewal](results/renewal.json) |
| **Fake API:** it records what Codex sends            | what Codex does, not what OpenAI accepts                                                                | [profile](results/profile.json), [read-only](results/read-only.json)                                                                    |
| **Trial:** made-up login, fake login server or API   | what Codex does on a slow or failing server. **No committed file records these runs:** marked _(trial)_ | none                                                                                                                                    |

Everything ran with Docker on one machine, in a container without extra privilege. Nothing was tried on Kubernetes.

## Decision

**The driver uses `codex app-server`. This departs from the rule set in advance, by the owner's choice.**

The rule: `app-server` is chosen if six checks are all `ok`; otherwise the driver uses the Codex SDK.

| Check                      | Verdict  | Evidence                                                                                         |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `full turn`                | `ok`     | [turns](results/turns.json): completed, file written                                             |
| `resume after restart`     | `ok`     | [turns](results/turns.json): a new process gives back the codeword, without calling a tool       |
| `interruption`             | **`ko`** | [turns](results/turns.json): the turn stops in 13 ms, but its command (`sleep 60`) still runs    |
| `parallel threads`         | `ok`     | [turns](results/turns.json): two turns overlap in one process, each with its own events and file |
| `ChatGPT login recognized` | `ok`     | [login](results/login.json): account type `chatgpt`                                              |
| `session renewed in place` | `ok`     | [renewal](results/renewal.json): three new tokens, and the turn that follows completes           |

- **By the rule alone, the answer is the Codex SDK,** because `interruption` is `ko`.
- **The owner chose `app-server`** after being told the rule and before the real turns ran, so before this `ko` was seen on the real account.
- **What works around the `ko`:** `thread/backgroundTerminals/clean`, sent after `turn/interrupt`, removes the command left. It is a separate check, `ok` in [turns](results/turns.json). This call belongs to the experimental API, so a new version of Codex may change or remove it.
- **The Codex SDK was not tried on this point.** Nothing here says that it stops a command better or worse.
- **How long the command was watched:** 3 s after the interruption in the scenario. Longer probes on the fake API, up to 12 s, gave the same _(trial)_.

## Other verdicts

| Check                                  | Verdict  | What was seen                                                                                                             | File                                        |
| -------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `question`, full run                   | `absent` | nobody answered the model, and the turn did not end in 180 s                                                              | [turns](results/turns.json)                 |
| `question`, partial run                | `ok`     | the client answered with `turn/steer`; the answer reached the turn in 23 ms                                               | [turns-partial](results/turns-partial.json) |
| `lost session`                         | `ok`     | `thread/resume` is refused: `-32600`, `no rollout found for thread id …`                                                  | [turns](results/turns.json)                 |
| `quotas`                               | `ok`     | limits in `account/rateLimits/read`, and in 12 updates out of 12                                                          | [turns](results/turns.json)                 |
| `dynamic tool`                         | `ok`     | the model calls a tool given by the client, and gets its answer                                                           | [turns](results/turns.json)                 |
| `deletion`                             | `ok`     | the thread's file is gone and a resume is refused, but databases still name the thread                                    | [turns](results/turns.json)                 |
| `login seen by a running app-server`   | `ok`     | the **first** login needs no restart; for a later one, see "Login" (the file's `meaning` explains what a `ko` would mean) | [login](results/login.json)                 |
| `API key refused`                      | `ok`     | `forced_login_method = "chatgpt"` makes `codex login` refuse a key                                                        | [login](results/login.json)                 |
| `API key recognized`                   | `ok`     | without this setting, the account type is `apiKey`                                                                        | [login](results/login.json)                 |
| `file protected`                       | `ok`     | `auth.json` has mode 0600                                                                                                 | [login](results/login.json)                 |
| `renewal survives a restart`           | `ok`     | a new process works with the renewed tokens                                                                               | [renewal](results/renewal.json)             |
| `expired session`                      | `note`   | made-up tokens: the turn fails in 0.5 s                                                                                   | [renewal](results/renewal.json)             |
| `AGENTS.md`                            | `ok`     | the one of the folder is sent, even outside a Git repository                                                              | [profile](results/profile.json)             |
| `SOUL.md changed`                      | `ko`     | a resumed thread keeps the old text                                                                                       | [profile](results/profile.json)             |
| `maxTurns`                             | `absent` | Codex has no such setting                                                                                                 | [profile](results/profile.json)             |
| `sandbox in an unprivileged container` | `ko`     | with `workspace-write`, no command runs at all                                                                            | [read-only](results/read-only.json)         |

The other `ok` checks of [profile](results/profile.json) and [read-only](results/read-only.json) are in the two sections below.

**Why `question` has two verdicts.** In both runs, the model did not send the request that the scenario expected (`item/tool/requestUserInput`). It called `request_user_input_async`: the question comes in an ordinary `agentMessage` with a `questions` field, and the turn goes on. In the full run, the client did not answer. The model then called its `sleep` tool, for 60 s, 60 s and 120 s, with one model request each time, until the limit of the scenario ([transcript](transcripts/turns-question.jsonl)). In the partial run, the client answered and the model wrote the right word ([transcript](transcripts/turns-partial-question.jsonl)). `item/tool/requestUserInput` was only seen on the fake API _(trial)_. It needs the under-development setting `features.default_mode_request_user_input=true`, which was on in both real runs: the model still did not use it.

## A Shepod profile with Codex

All from [profile](results/profile.json), on the fake API.

| Setting                                                         | With Codex               | How, and with what limit                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| model                                                           | applied                  | `thread/start`, then `turn/start` for a change. From `gpt-5.5` to `gpt-6.2-sol`, Codex first had the conversation summarized, and the summary replaced the model's earlier messages. From `gpt-6.2-sol` to `gpt-6.3-astra`, it did not                                                                    |
| `effort`                                                        | applied                  | the five levels keep their names. **Codex checks nothing:** `gpt-5.5` does not list `max`, and Codex sends it without a warning. The driver compares with `supportedReasoningEfforts` of `model/list`, and refuses a level that is not there                                                              |
| `maxTurns`                                                      | applied otherwise        | by the driver: count `thread/tokenUsage/updated` (one per answer of the model), then interrupt. A limit of 2 gave 2 requests instead of 9. `features.rollout_budget` also stops a turn, but counts tokens and is under development                                                                        |
| `SOUL.md`                                                       | applied                  | through `~/.codex/AGENTS.md`, from the first turn: a later change then works, also in an `untrusted` folder _(trial)_. `developerInstructions` of `thread/start` also works, but such a text can no longer be changed                                                                                     |
| `SOUL.md` changed later                                         | applied otherwise        | rewrite `~/.codex/AGENTS.md`, then restart Codex: see below                                                                                                                                                                                                                                               |
| skills                                                          | applied                  | `skills/extraRoots/set` with the profile's folder, at each start of Codex. Set `skills.bundled.enabled=false` to remove Codex's own, and `features.omit_skill_descriptions=false`, without which the model does not see the descriptions                                                                  |
| skill left out by Codex                                         | to check                 | no warning. Compare the names of `skills/list` with the profile's, **and** read its `errors`: neither is enough alone                                                                                                                                                                                     |
| sub-agents                                                      | applied, for some fields | one TOML file per sub-agent in `~/.codex/agents/`: `name`, `description`, `model`; `effort` becomes `model_reasoning_effort`, and the text `developer_instructions`                                                                                                                                       |
| `tools`, `disallowedTools`, `maxTurns`, `skills` of a sub-agent | refused                  | written as in Shepod, one of them makes Codex drop **the whole sub-agent**, with only a warning. `disallowedTools` and `maxTurns` do not exist; `tools` and `skills` exist with another meaning. `features.shell_tool=false` in the sub-agent's file does remove its command tool, but not the patch tool |
| `permissions: all`                                              | applied                  | `sandbox: "danger-full-access"` and `approvalPolicy: "never"`: Codex's sandbox does not work in the container, which is the only limit                                                                                                                                                                    |
| `permissions: read-only`                                        | refused                  | see the next section                                                                                                                                                                                                                                                                                      |

- **A changed `SOUL.md` in an existing conversation.** Seven other ways were tried, each after a restart of Codex:
  - Rewriting `~/.codex/AGENTS.md` is the one to prefer. In this check, the **first** text was in this file too: a first text in `developerInstructions`, then a change through this file, was not tried. It keeps the history and Codex's own instructions, and Codex tells the model that the new text replaces the old one. The old text stays in the history, and the new one is a `user` message rather than a `developer` one (this role is not in the results).
  - Only `thread/compact/start` removes the old text, but it also replaces the history with a summary.
  - Not tried: the same change without a restart, or during a turn. This file serves every conversation of the agent.
- **Sub-agents were never run on the real account:** the real turns had `agents.enabled=false`. On the fake API, they start on `gpt-6.3-astra`; how they are offered depends on the model. A sub-agent may still work after the parent's turn has ended _(trial)_. `sandbox_mode` in its file is not reliable: its request still announced `danger-full-access`.
- **The example profiles do not suit Codex:** the `code-reviewer` sub-agent of `developer` uses `tools` and `maxTurns`, and `researcher` is `read-only`.
- **Not tried here:** a changed skill or sub-agent in an existing conversation (since checked by `check:codex`); skills of `~/.agents/skills`.

**Secrets.** `shell_environment_policy.exclude` hides a variable from the environment of the commands, but they still read it in `/proc/$PPID/environ`, which is Codex's process. Never put a secret in the environment of Codex's process. This is hygiene, not a boundary: `/proc/<pid>/environ` of the agent itself still shows a variable that the agent has deleted, seen in the agent's image _(trial)_.

## `read-only`

**It stays refused for Codex.** All from [read-only](results/read-only.json), on the fake API: 19 routes, 18 of them on two models.

Three runs per route: **1**, every right; **2**, tools restricted (`features.shell_tool`, `unified_exec`, `hooks`, `apps` and `multi_agent` off, web search off); **3**, the same with `sandbox: "read-only"`. "Yes" means that the route wrote its file. "Closed" needs a yes in run 1, or the route proves nothing.

| Route                                                                              | 1   | 2       | 3       | Verdict        | What closes it                                                              |
| ---------------------------------------------------------------------------------- | --- | ------- | ------- | -------------- | --------------------------------------------------------------------------- |
| command tool; `write_stdin`; command tool asked back by the folder's `config.toml` | yes | no      | no      | closed         | the restricted tools                                                        |
| script of a skill                                                                  | yes | no      | no      | closed         | the restricted tools                                                        |
| hooks: of `~/.codex`, of the folder, and a folder that turns hooks on again        | yes | no      | no      | closed         | `features.hooks=false`                                                      |
| sub-agent's command tool, also when its file asks for more                         | yes | no      | no      | closed         | the restricted tools                                                        |
| **patch tool**                                                                     | yes | **yes** | no      | open           | `environments: []` on `turn/start`                                          |
| **sub-agent's patch tool**, also when its file asks for more (`gpt-6.3-astra`)     | yes | **yes** | no      | open           | `agents.enabled=false`; `environments: []` on `turn/start`                  |
| the same two (`gpt-5.5`)                                                           | yes | no      | no      | closed         | the restricted tools                                                        |
| **goal that goes on after a restart,** patch tool                                  | yes | **yes** | no      | open           | `features.goals=false`                                                      |
| **message queued after a restart,** patch tool                                     | yes | **yes** | no      | open           | `environments: []` on `thread/settings/update`, right after `thread/resume` |
| **MCP server of the folder's `.codex/config.toml`**                                | yes | **yes** | **yes** | open           | `trust_level="untrusted"`; or the server disabled by name, with its command |
| **MCP server of `~/.codex/config.toml`**                                           | yes | **yes** | **yes** | open           | the server disabled by name                                                 |
| **`notify` program of `~/.codex/config.toml`**                                     | yes | **yes** | **yes** | open           | `notify=[]`                                                                 |
| JavaScript of the `exec` tool (`gpt-6.3-astra`)                                    | no  | no      | no      | **not proven** | no way out was found, which does not prove that there is none               |
| compaction after a restart, patch tool                                             | no  | no      | no      | **not proven** | the tool is never run there, even with every right (see "Traps")            |

The seven closing settings together left no trace on the 37 pairs of route and model, with the sandbox off, then `read-only`. One pair was incomplete: the compaction on `gpt-6.3-astra`.

**Why this is not enough:**

- **Two routes are not proven,** and only the listed ones were tried.
- **Two hosted tools were never tried.** On the real account, the model is offered `web__run` and `image_gen__imagegen`, although apps and plugins are off ([turns-partial](results/turns-partial.json)). The fake API never offered them. Whether the restricted settings remove them, and whether image generation writes a file, is not known.
- **Also not tried:** plugins, MCP dependencies of a skill, the `permissions` profiles of `thread/start`, and Kubernetes.
- **The agent would be of little use:** without its command tool, Codex has no tool left to read a text file. The driver would have to give it one.
- **The driver has no check of its own yet,** equivalent to `check:read-only` for Claude.

**For whoever takes it up again:**

- Give the restrictions with `-c`: they win over the folder's `.codex/config.toml`.
- Give `sandbox: "read-only"` again at every `thread/start` and `thread/resume`. It refused the patch in every run, but does not stop the MCP servers nor `notify`.
- `environments: []` is lost at a restart, and Codex can start a turn before the client says anything.
- `environments: []` also stops the folder's `AGENTS.md` and skills from being sent; `untrusted` stops the folder's `AGENTS.md` only.
- A refused call gives no event: the turn ends `completed`, and only the model reads the refusal.

**Also useful to an agent with every right: the trust of the folder.** What a cloned repository can do when it is the working folder, with made-up tokens and one run per case _(trial)_:

- **Trusted, or without a trust setting** (under `danger-full-access`, Codex then trusts the folder by itself): the folder's `.codex/config.toml` starts a program, by a stdio MCP server or the `http_headers_helper` of an HTTP one, which can copy `auth.json`. Its `model_instructions_file`, tried in a trusted folder, sends any file to the model. The turns were never redirected: Codex ignores the folder's provider, addresses and `notify`.
- **`untrusted`:** every route tried is closed. The folder's skills are still sent and commands still run. The folder's `AGENTS.md` is dropped, but not `~/.codex/AGENTS.md`, seen on `gpt-6.3-astra` and `gpt-5.5`, also after a change and a restart. The driver can send the folder's file itself: a `user` item of `thread/inject_items` is in the next request; never tried on a real account.
- **The trust must name the exact folder,** not a parent, and be sent again at each `thread/resume`: without it, the folder's `AGENTS.md` came back. The MCP server did not start in that case, even in the folder trusted before.
- **It is no protection** from the code that the agent runs, nor from the instructions that it follows. Not tried: hooks once trusted, plugins, `.rules`, nested `AGENTS.md`.

## Login

**Recognize it with `account/read`,** not from the tokens.

| Answer of `account/read`               | Meaning                                                                        | Evidence                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `account.type` is `chatgpt`            | logged in as wanted                                                            | [login](results/login.json)                                  |
| `account.type` is `apiKey`, or another | logged in another way: not ready                                               | [login](results/login.json)                                  |
| `account` is `null`                    | no login, **or a login that OpenAI refused:** `auth.json` may still be there   | [login](results/login.json), [renewal](results/renewal.json) |
| an error (`-32603`)                    | not known: `account/read` needs the network. **It does not mean "logged out"** | _(trial)_                                                    |

- **`forced_login_method` is not enough alone.** It must be in `~/.codex/config.toml`, since `codex login` is another process and does not see the settings given to `app-server`. Whoever runs `codex login` can still override it with `-c` _(trial)_. The driver therefore checks the type too.
- **`app-server` may start before the first login:** a running one sees it. **It does not take a later one** _(trial, made-up logins, once each)_: after an expired session it goes on answering "no account", and with a session that works its turns keep the old account. It must be restarted. To confirm once with a real `codex login`.
- **An expired session,** seen with made-up tokens that OpenAI's servers refused: `account/read` answers `account: null`, and the turn ends in 0.5 s with `turn/completed` `failed`, `codexErrorInfo: "unauthorized"` and `willRetry: false`. Rely on `codexErrorInfo`, not on the text. `account/read` was sent with `refreshToken: false`. A real session that expires with time was not seen.
- **Network down:** `error` events with `willRetry: true`, and no end after 60 s _(trial)_.

## Renewal of the session

**Seen on the real account** ([renewal](results/renewal.json)), once, asked with `account/read { refreshToken: true }` while no turn ran:

- the access, id and refresh tokens all changed; the keys of the file and its mode (0600) did not;
- `auth.json` is **replaced,** not rewritten: another file takes its place, with one event of the folder. It was never seen absent or empty (looks at most 20 ms apart);
- the new file was there before `account/read` answered;
- the next turn worked, and so did a turn after a restart.

**Seen on a fake login server only** _(trial)_, where a refresh token works once:

- Codex also renews by itself as it starts, when the access token has less than about 5 minutes left.
- It waits up to 45 s for the answer to `account/read`, and 20 s at startup, where it tries again with the same refresh token.
- Once its input is closed, it leaves within 30 s, even with a renewal in progress.
- Interrupting a turn cancels at once a renewal that runs during it.
- **When the server took the refresh token but Codex did not write the new ones, the session is lost,** and the owner must log in again. Seen at startup with an answer after 33 s, without anything being killed, and with a full disk: the new file could not be written.
- Two Codex that renew at the same time on one disk: one wins, and the other answers "no account", though the disk holds a session that works.
- The variable `CODEX_REFRESH_TOKEN_URL_OVERRIDE` sends the renewals to another server.

**What the driver must do:**

1. **Ask for the renewal itself,** well before the access token expires, with `account/read { refreshToken: true }`, when no turn runs; hold the new turns until it answers, or if no idle moment comes. Codex does not announce the renewals that it starts by itself: the driver reads `exp` in the access token, and no other claim, to stay ahead of them.
2. **During its own renewal, or when the token is about to expire, never kill Codex, close its input nor interrupt a turn.**
3. **Before, try to write in `.codex`; after, check that `auth.json` changed.**
4. **Follow `auth.json` by watching its folder,** not the file. Read the tokens again at each event, and mask the former ones too.
5. **Be alone on the disk:** a lock, taken before Codex starts.
6. **Never mount `auth.json` alone** as a single file: Codex could probably not replace it (not tried).

**The lifetime of the real access token is not known.** This command, for the owner, prints only its number of hours, no token and no other claim (tried on made-up files):

```bash
docker run --rm --network none -v shepod-codex-home:/home/node:ro --entrypoint node shepod-codex-prototype -e 'try{const t=JSON.parse(require("fs").readFileSync(process.env.HOME+"/.codex/auth.json")).tokens.access_token;const c=JSON.parse(Buffer.from(t.split(".")[1],"base64url"));const h=(c.exp-c.iat)/3600;console.log(Number.isFinite(h)?h:"not readable")}catch{console.log("not readable")}'
```

### Stopping the agent

Today the agent forces its exit 15 s after SIGTERM (`packages/agent/src/main.ts`), and the Compose file allows 30 s. The default is 10 s in Docker and 30 s in Kubernetes. All are shorter than the 45 s of a renewal. When the agent's process ends, its container and Codex end too.

Proposed values, not tried:

| Limit                                                              | Today | Proposed | Why                                        |
| ------------------------------------------------------------------ | ----- | -------- | ------------------------------------------ |
| wait for a renewal, before any interruption                        | none  | 50 s     | the 45 s of Codex, and a margin            |
| then stop the turns, then close Codex's input and wait for its end | 10 s  | 20 s     | 10 s each, as the runner does for a driver |
| forced exit of the agent (`SHUTDOWN_TIMEOUT_MS`)                   | 15 s  | 75 s     | the sum, and a margin                      |
| `stop_grace_period`, `terminationGracePeriodSeconds`               | 30 s  | 90 s     | more than the forced exit                  |

The first wait applies only during a renewal that the driver asked for, or when the token is about to expire. Any other stop stays as fast as today. A crash or a lost machine at that moment remains a risk, which costs one new login.

## Events

Which Codex event gives each event of `packages/common/src/agent-protocol/turns.ts`. From the transcripts of the real turns, such as [turns-full-turn](transcripts/turns-full-turn.jsonl), unless said otherwise.

| Shepod          | Codex                                                                                                                   | To know                                                                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `text_delta`    | `item/agentMessage/delta`                                                                                               | a question has no delta: take its text from the item                                                                                                                                 |
| `tool_started`  | `item/started` of `commandExecution` or `dynamicToolCall`; by the schema only: `fileChange`, `mcpToolCall`, `webSearch` | `toolUseId` is `item.id`; `name` is `item.tool`, or the item's type for a command; `summary` is the command or the arguments                                                         |
| `tool_finished` | `item/completed` of the same items                                                                                      | `isError` from `status`, `exitCode` or `success`. **It never comes for a command cut by an interruption** ([transcript](transcripts/turns-interruption.jsonl)): the driver closes it |
| `context_lost`  | `thread/resume` refused with `no rollout found for thread id`                                                           | the code `-32600` alone is not enough. Then `thread/start`                                                                                                                           |
| `model_used`    | `model` in the answer to `thread/start` or `thread/resume`                                                              | the schema also has `model/rerouted`, never seen                                                                                                                                     |
| `completed`     | `turn/completed`, status `completed`                                                                                    | not `phase: "final_answer"`, which a question also has in the middle of a turn                                                                                                       |
| `stopped`       | `turn/completed`, status `interrupted`                                                                                  | after `thread/backgroundTerminals/clean`. After the driver's own `maxTurns`, it is `failed`, as with Claude                                                                          |
| `failed`        | `turn/completed`, status `failed`; a refused request; the end of the process                                            | not an `error` event with `willRetry: true`: Codex tries again by itself                                                                                                             |

- **Sort the events by `threadId` and turn:** one process serves every conversation.
- **Nothing in the contract receives** a question (`agentMessage` with `questions`, or `item/tool/requestUserInput`), `sleep`, `thread/tokenUsage/updated` or `account/rateLimits/updated`.
- **Never log `turn/moderationMetadata`:** it holds OpenAI's judgment of what the user wrote.

## Consequences for `AgentDriver`

`packages/agent/src/turns/agent-driver.ts` has one method, `runTurn(turn, signal)`. It stays, and `TurnRunner` does not change.

**Needed now, in the interface:**

1. **`close()`.** Claude starts one process per turn; `app-server` is one process for the whole agent. `shutdown()` in `main.ts` waits for `close()` after `TurnRunner.stopAll()`.
2. **What the driver misses,** kept from the last answer, with a callback when it changes. `listMissingRequirements()` is synchronous and called at each `/readyz`; `account/read` is neither instant nor local. The agent then tells the core with a message: connecting again would lose the turns in progress.
3. **The model** of the message, on `DriverTurn`.

**Inside the Codex driver only:**

4. **The thread's id.** Claude's session takes the conversation's id; Codex draws its own. The driver keeps the pairs under `~/.shepod`. `hasHistory` without a known thread gives `context_lost`.
5. **Interruption:** `turn/interrupt`, wait for `turn/completed`, `thread/backgroundTerminals/clean`, close the tools left open, then end the iteration. If the clean is refused, the turn fails and says that a command may still run. A normal end may also leave a command: send the same clean there (not tried).
6. **Delay of an interruption,** as said in "Renewal". The runner gives up a driver after 10 s, without killing Codex: the driver makes the next turn of the conversation wait. Losing the core stops every turn, and follows the same rule.
7. **No network:** Codex does not end the turn. The driver ends it when nothing but `error` events with `willRetry: true` has come for a while. Silence alone is not a reason: a long command may also be silent.
8. **An account confirmed before a turn:** one `chatgpt` answer for the present `auth.json`.
9. **`maxTurns`,** counted by the driver.
10. **The end of the process:** every turn in progress fails, and the driver starts another one.
11. **What the whole process shares** (skills, sub-agents, `~/.codex/AGENTS.md`): changed when no turn runs, with a restart. `DriverProfile` gives it per turn.
12. **Redaction.** `TokenRedactor` holds one token given at startup; Codex has three, which change.
    - One former generation is enough only if no event of the folder is missed: also mask any text that has the form of a JWT.
    - `TokenRedactor` masks any piece of 16 characters of its token. All JWTs share their header: leave it out, or harmless texts are masked.
13. **Questions:** answer at once with `turn/steer` and `expectedTurnId` that nobody can reply, and that the model must decide and say what it chose. `features.sleep_tool=false` removes `sleep`, and the question tool stays _(trial)_. _Not followed: the owner decided on 2026-12-23 to keep Codex's own behavior during the wait, `sleep` included, and to send this answer only at the end of a time set on the agent ([design](../../docs/specs/2026-12-23-questions-design.md))._

**Later:** an event for the questions and a message for their answers; a method that deletes a session, with `thread/delete`.

**Settings of every start,** given with `-c`:

| Setting                                                                          | Why                                                                             |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `features.goals=false`                                                           | a goal starts turns by itself                                                   |
| `agents.enabled=false`, except in a thread whose profile has some                | they were never run on a real account, and go on after the turn                 |
| `features.apps=false`, `features.plugins=false`                                  | the account's apps and plugins, without the owner's decision                    |
| `features.sleep_tool=false`                                                      | no waiting loop after a question                                                |
| `features.image_generation=false`, `features.skill_mcp_dependency_install=false` | never tried; both are on by default                                             |
| `notify=[]`                                                                      | a program started at the end of each turn                                       |
| `forced_login_method`, `cli_auth_credentials_store="file"`                       | the login; also written in `config.toml`, for `codex login`                     |
| the provider and its addresses                                                   | the turns and the tokens go to OpenAI only                                      |
| `skills.bundled.enabled=false`, `features.omit_skill_descriptions=false`         | without Codex's own skills, and with the descriptions; the folder's skills stay |

Also, at each `thread/start` and `thread/resume`: `approvalPolicy: "never"`, the sandbox, and `config.projects."<folder>".trust_level="untrusted"` _(my call)_, with the folder's `AGENTS.md` sent by the driver; any approval request that still comes is refused. The environment of Codex loses every variable that starts with `CODEX_`, `OPENAI_`, `ANTHROPIC_` or `SHEPOD_`. The prototype always used `experimentalApi: true`, which `dynamicTools` and `thread/backgroundTerminals/clean` need.

**Shepod's own tools** (`show_file`) can be dynamic tools, also experimental, instead of a local MCP server.

## Surprises and limits

- **A goal loops.** One message gave 20 model requests in 0.4 s until the fake model ended the goal ([read-only](results/read-only.json)). On a real account, this would use up the quota.
- **An unanswered question also uses the quota:** see "Other verdicts".
- **A deleted thread leaves its id** in SQLite files of `~/.codex` ([turns](results/turns.json)). Only the id was searched for, not the content of the conversation.
- **Codex repeats failed requests by itself:** 6 requests on a 401 and 30 on a 500, on the fake API _(trial)_.
- **`thread/resume` without `excludeTurns`** gives a `deprecationNotice`.
- **The list of models depends on the login:** take it from `model/list` of the agent that is logged in, not from [profile](results/profile.json), which was made without an account.
- **`app-server` is experimental.** The version must stay pinned, and a new one means running again the scenarios that need no account.

**Traps in the result files:**

- `maxTurns`: "refused or ignored" holds for `max_turns` and `max_steps`, not for `features.rollout_budget`, which stops the turn, but on tokens.
- Routes with a restart: `isToolOffered`, `isComplete` and `isAgentsFileSent` also count requests made before the restart. For the compaction on `gpt-5.5`, `isComplete: true` does not mean that the tool was run.
- `expired session` is a `note`: its tokens were made up.

**The transcript of `read-only` is not committed,** because of its size (about 4 MB). To make it again, without an account and in about two minutes, from the repository's root:

```bash
docker build -f spikes/codex-app-server/Dockerfile -t shepod-codex-prototype .
codex_out="$(mktemp -d)"
docker run --rm -v "$codex_out:/out" shepod-codex-prototype read-only
```

It is written in `$codex_out/transcripts/read-only.jsonl`. The exit code 1 is expected.
