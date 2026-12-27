# One provider per agent: Claude Code, Codex, later OpenAI

December 22, 2026 · design · approved by the project owner in the conversation. Points marked _(my call)_ are the builder's proposals. It completes the [V1 design](2026-12-18-v1-scope-design.md) (points 4 and 5) and amends the [profiles design](2026-12-22-profiles-design.md) and the [model choice design](2026-12-22-choose-model-design.md).

Amended on December 23, 2026, after the prototype and two architecture reviews.

**Confirmed by the owner on December 23, 2026:**

- `SHEPOD_PROVIDER` and `SHEPOD_MODEL` are required, without a default value;
- the core reads only version 2 of `shepod.yaml`;
- up to 90 seconds to stop a Codex agent, only while its session is being renewed;
- a Codex agent is "not ready" after an expired session, until a new login;
- a changed `SOUL.md` also reaches the existing Codex conversations, through `~/.codex/AGENTS.md`;
- an example profile made for Codex, since the present ones do not suit it;
- the questions of Codex have their card in the conversation from its first delivery;
- two deliveries: the provider of an agent first, then the smallest usable Codex agent.

The other points marked _(my call)_ remain the builder's proposals.

**Delivered on December 24, 2026:** the smallest usable Codex agent ([order of work](#order-of-work)). It was checked with the real Codex 0.179.0, a fake ChatGPT and made-up logins, as a script (`check:codex`) and in the images.

It was then tried the same day with one real ChatGPT login: a message, a command, a question answered, a stop, a message after it, a resumption after a restart, and the forced address. The access token of this login lives 10 days.

**Still to check with the owner's account, or to confirm:**

- a renewal of the login, and one new `codex login` on an agent already logged in: neither was tried with a real account;
- a cloned repository's own settings are ignored unless the profile trusts it, with Codex and with Claude Code, and the driver gives its `AGENTS.md` or `CLAUDE.md`: with the worktrees.

## Intent

Run Codex agents next to Claude Code agents. Each agent works with one provider, and only one (owner's decision), so that it is always clear which account an agent uses.

**Out of scope:** the `openai` provider itself, which only has its place reserved here; several accounts or providers in one agent; a sign-in from the web screen; GitHub access; continuing a conversation with another agent (see "Later").

**What would make it a failure:** an agent that uses another account than the one expected without saying so; a provider's credential within reach of another provider's agent; a `read-only` Codex agent that writes a file or runs a command.

## What the user sees

**`SHEPOD_PROVIDER` selects the agent's provider** (owner's decision), and the agent then checks that it has this provider's credential, and no other:

| `SHEPOD_PROVIDER` | Credential                                       | Runs the turns                            | Paid by                  |
| ----------------- | ------------------------------------------------ | ----------------------------------------- | ------------------------ |
| `claude-code`     | the `SHEPOD_CLAUDE_OAUTH_TOKEN` variable         | Claude Code, through the Claude Agent SDK | the Claude subscription  |
| `codex`           | a login made in the agent, kept on its disk      | Codex, through `codex app-server`         | the ChatGPT subscription |
| `openai` (later)  | the `SHEPOD_OPENAI_API_KEY` variable _(my call)_ | Codex, with an API key _(my call)_        | usage, on the API        |

- **The variable is required** _(my call)_: no default chooses an account in silence, and the agent is not ready without it. Existing agents add `SHEPOD_PROVIDER=claude-code` and `SHEPOD_MODEL` when they are updated.
- **The provider is named `claude-code`, not `claude`** (owner's decision): it names what runs the turns, not the model.
- **`SHEPOD_MODEL` gives the default model** (owner's proposal), by its full name, such as `claude-opus-5-6`. It is required too _(my call)_, so that no update of an SDK changes the model in silence. The agent is not ready when it is missing, or does not look like a name of its provider's models: only the form and the prefix are checked, and an unknown model fails the turn _(my call)_.
- **Provider and model are written in one place only** (owner's decision): both leave `profile.yaml`, which keeps what the agent is and may do: `description`, `effort`, `maxTurns`, `permissions`, `SOUL.md`, the skills and the sub-agents. A profile that still has `provider` or `model` is an error that says to move it to the agent's variables (see "The format of the repository").
- **Its own credential is missing:** the agent is not ready, and `/readyz`, `/status` and the front end say what to do: set the variable, or log in to Codex.
- **Another provider's credential is there:** the agent is not ready either, and names what to remove. This covers Shepod's variables, and a login left on the disk by a former provider, in both directions: Codex's in a Claude Code agent, Claude Code's in a Codex agent. The commands of the agent could read it.
- **A Codex login must be a ChatGPT login.** Codex also accepts an API key, which would be billed by usage while the owner believes the subscription pays. The agent writes `forced_login_method` in Codex's `config.toml`, so that `codex login` accepts ChatGPT only. This setting can be overridden, so the agent also asks Codex for the type of the account (`account/read`), and is not ready when it is another one _(my call)_. The apps connected to the ChatGPT account are never offered to the agent without the owner's decision.
- **A sub-agent may still name its own model** in the profile. One of another provider is an error: the agent takes no message, and the front end names the sub-agent, the model and the provider. Without this setting, it uses the conversation's model.
- **The front end shows each agent's provider and default model.** The selector's first choice becomes "(default)" instead of "(profile)", and it only offers that provider's models. It also works without a configuration repository.
- **Changing the default model restarts the agent,** which ends its turns in progress. For one conversation, the selector changes the model without a restart; it says that Codex may then replace the history with a summary _(my call)_.
- **Changing an agent's provider** keeps its conversations readable, but the new provider does not know what was said in them. The documentation advises a new agent instead.

### Every case

The rule: **a missing or wrong prerequisite of the agent**, variable or credential, makes `/readyz` answer 503 with what to do (owner's decision). The agent still starts: `/livez` answers 200, it connects to the core, and the front end shows the same reason. **A wrong profile** leaves `/readyz` at 200, since it comes from the core and the pod has nothing to fix: the agent refuses the messages and says why.

On Kubernetes, the pod is then `Running` but not `Ready`, and never restarts in a loop. This is also what makes the Codex login possible, since `kubectl exec` needs a running container.

| Provider           | Variables and credential                                     | Result                                                                                    |
| ------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| missing or unknown | any                                                          | not ready: names the variable                                                             |
| any                | `SHEPOD_MODEL` is missing, or names another provider's model | not ready: names the variable                                                             |
| `claude-code`      | its token, and nothing else                                  | **ready**                                                                                 |
| `claude-code`      | no token                                                     | not ready                                                                                 |
| `claude-code`      | an OpenAI key, or a Codex login on the disk                  | not ready: to remove                                                                      |
| `claude-code`      | an expired token                                             | ready, but the turn fails                                                                 |
| `codex`            | a ChatGPT login, and nothing else                            | **ready**                                                                                 |
| `codex`            | no login, or a lost disk                                     | not ready, then ready after the login, without a restart                                  |
| `codex`            | a Claude token or an OpenAI key in the variables             | not ready: to remove                                                                      |
| `codex`            | a Claude Code login on the disk                              | not ready: to remove                                                                      |
| `codex`            | a login with an API key                                      | not ready: log in with ChatGPT                                                            |
| `codex`            | an expired session                                           | the turn fails and asks for a new login; then not ready, until that login _(my call)_     |
| `codex`            | a new login, after an expired session                        | ready again, once the agent has restarted Codex _(my call)_                               |
| `codex`            | a new login, while another one works                         | the turns in progress end with the old account, the next ones use the new one _(my call)_ |
| `codex`            | a login that Codex cannot check, without network             | ready, but no turn runs before Codex confirms the account: the message fails _(my call)_  |
| `codex`            | the network lost during a turn                               | the agent ends the turn, after a delay without progress _(my call)_                       |
| `codex`            | another process uses the same disk                           | not ready: another instance uses this disk _(my call)_                                    |

| Profile and conversations                                          | Result                                                               |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| no configuration repository                                        | works, with the agent's model                                        |
| a repository still in version 1                                    | refused for every agent, with what to change                         |
| `provider` or `model` in a profile                                 | the agents of this profile refuse                                    |
| a sub-agent with another provider's model                          | the agent refuses                                                    |
| a `read-only` profile on a Codex agent                             | the agent refuses, until every route is closed and a check proves it |
| a setting that Codex cannot apply, on a Codex agent                | the agent refuses, and names the setting _(my call)_                 |
| an agent of the previous contract version                          | refuses: it needs an update                                          |
| the provider changed, in an existing conversation                  | goes on, with "context lost"                                         |
| the provider changed, and the conversation had chosen an old model | the selector goes back to the default                                |
| the provider changed, and a message waits with an old model        | this message fails and says why: its model never changes in silence  |

### Log in to Codex

1. Start the agent with `SHEPOD_PROVIDER=codex`: it is online, but not ready.
2. Run the login in it, for example `docker compose exec agent-demo codex login --device-auth`, or the same with `kubectl exec`. It is the only `codex` command to run by hand beside the agent.
3. Open the link in a browser and enter the code. No browser is needed in the container.
4. The agent becomes ready by itself, without a restart.

[Device code login](https://developers.openai.com/codex/auth) is in beta, and must first be allowed in the security settings of ChatGPT.

### The trusted repositories

A cloned repository can hold settings that start a program, such as an MCP server or a hook, which can read the agent's credential. On a PC, Claude Code asks whether to trust a folder; in Shepod, nobody is there to answer. So the profile lists the repositories to trust (owner's wish), for both providers:

```yaml
trustedRepositories:
  - github.com/jbwittner/shepod
```

> [!CAUTION]
> **This list limits a leak, it does not prevent one.** A trusted repository can steal everything in the agent's container, its credential included. One that is not trusted still can, through the code that the agent runs or the instructions that it follows. The user guides must keep saying so when this list is delivered (owner's wish).

- **Not listed, or no list:** the repository's settings are ignored, and its instructions (`AGENTS.md`, `CLAUDE.md`) are still followed. The agent works on its code as usual.
- **Listed:** everything it brings is loaded too (settings, skills, sub-agents, commands, hooks), except for a `read-only` profile. The owner confirmed on 2026-12-25 that a repository must be trusted for that.
- **Full addresses only** _(my call)_, without `jbwittner/*`: a fork of someone else's project would be trusted without being chosen.
- **The address is the one that Shepod cloned** _(my call)_, never the one written in the folder, which the agent can change.
- **In the profile, not in a variable of the pod** _(my call)_: it says what the agent may do, like `permissions`, and changes without a restart. An agent must therefore never be able to write to the configuration repository, as [the documentation](../profiles.md) already asks.
- **Its limit:** a branch or a pull request of someone else in a trusted repository can change these settings too.
- **It comes with the worktrees** of the V1 design. Until then, a conversation starts in an empty folder, and the agent clones into it by itself: no repository is the working folder, so there is nothing to trust.

### The format of the repository

- **`shepod.yaml` goes to `version: 2`** (owner's request to ask for a version, which already exists: `version: 1` is required today). It covers the whole repository, profiles included.
- **The core only reads version 2** _(my call)_. For version 1, the error says what to do: move `provider` and `model` to the agents' variables, then write `version: 2`. Reading both formats would be more code, while the agents must be updated anyway.
- **The model to copy stays `examples/agents-config/`,** which moves to version 2. Its `developer` (a sub-agent with `tools` and `maxTurns`) and `researcher` (`read-only`) profiles do not suit Codex: it gains one that does _(my call)_.
- **A JSON Schema helps before the commit** (owner's request): the editor completes the settings, and marks an unknown one or a wrong value. The example files name their schema in their first line:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/jbwittner/shepod/main/schemas/shepod.v2.schema.json
version: 2
```

- **The core remains the only judge.** The schema sees neither a missing folder, nor a sub-agent's model that does not suit the provider, nor the header of the skills and sub-agents, which are Markdown files.

## Approaches

| How many providers an agent has         | For                                 | Against                                                                                                   |
| --------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Only one** (chosen by the owner)      | simple; each credential stays apart | two agents to run both; a used-up quota stops the agent                                                   |
| Both, chosen when a conversation starts | a single agent to deploy            | each provider's commands can read the other's credential; every profile must hold on both                 |
| Both, changed during a conversation     | goes on when a quota is used up     | the same, and a session does not pass from one to the other: the context must be sent again or summarized |

| Where the credentials live                                                 | For                                                       | Against                                                                                                                        |
| -------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **In each agent, one provider each** (chosen by the owner)                 | simple; isolated; the core still sees no model credential | one `codex login` per Codex agent                                                                                              |
| In the core, sent as they are to the agents                                | a single place                                            | Codex renews its session by replacing it: copies on several agents invalidate each other                                       |
| In the core, which renews the ChatGPT session and sends short-lived tokens | a single login; nothing lasting on the agent              | more code; a core exposed to the web holds every account; Anthropic's terms restrict who may store or relay Claude credentials |

| What decides the provider                              | For                                                             | Against                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------- |
| **A `SHEPOD_PROVIDER` variable** (chosen by the owner) | explicit, next to the credential it goes with; known at startup | one more variable                                                    |
| The credential that is set                             | nothing more to configure                                       | a Codex agent that waits for its login has no credential             |
| `provider` in `profile.yaml`                           | visible in Git, next to the profile                             | unknown before the core sends it; does not work without a repository |
| Both, compared with each other                         | an extra check                                                  | the same information twice, to change in two places                  |

| Where the default model is                            | For                                                                                                                                                          | Against                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| **A `SHEPOD_MODEL` variable** (proposed by the owner) | next to the provider it depends on, and checked with it at startup; a profile works with any provider, except for the settings that one of them cannot apply | a change restarts the agent                                                   |
| `model` in `profile.yaml` (profiles design)           | a change needs a commit only, without a restart                                                                                                              | may contradict the provider, which is only known once the agent has connected |

| Where the JSON Schema comes from                          | For                                            | Against                                                |
| --------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| **Generated from the zod schemas, committed** _(my call)_ | a single source of truth, as for the contracts | some rules written in code do not pass into it         |
| Written by hand, and read by the core too                 | one file for the editor and the core           | replaces zod and its error messages; no inferred types |

| How a Codex agent gets its session             | For                                | Against                                                          |
| ---------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------- |
| **A login in the agent** (chosen by the owner) | a session of its own, never copied | a command to run once in the container                           |
| An `auth.json` in a variable (V1 design)       | no command in the container        | the copy goes stale at the first renewal; a secret more to carry |

## How it works

Facts marked _(trial)_ were seen only with made-up tokens and fake servers, never on a real account, and no committed file records them.

- **Agent:** at startup, it reads `SHEPOD_PROVIDER`, `SHEPOD_MODEL` and the credentials' variables, then removes the credentials from its environment. The provider chooses the driver. Without a valid provider or model, there is no driver and the agent takes no turn, but its HTTP API and its connection to the core still start.
- **Readiness:** every check goes through `listMissingRequirements()`, which already feeds `/readyz`, `/status` and the `hello`; `/readyz` still depends on neither the core nor the WebSocket.
- **The Codex login is not checked on each call** _(my call)_: `account/read` takes time and needs the network. The driver asks at startup, when `auth.json` changes and when a login is refused, and `/readyz` reads the last answer. An error is not a missing login: with an `auth.json` on the disk, the agent stays ready.
- **A turn needs a confirmed account** _(my call)_: one answer `chatgpt` for the present `auth.json`. Without it, the driver asks again before the turn, and fails the turn if there is still none: it never runs on an unknown account.
- **Standard variables** of the providers (`ANTHROPIC_*`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN`…) are not passed on to the SDK, as `claudeEnvironment()` already does for Claude's. For Codex, every variable that starts with `CODEX_`, `OPENAI_`, `ANTHROPIC_`, `CLAUDE_CODE_` or `SHEPOD_` is removed _(my call)_: one of them can send the renewals to another server _(trial)_.
- **Contract:** the `hello` gains `provider` (`claude-code` or `codex`) and `model`, each absent when the agent has no valid one; the settings sent to the agent lose theirs. `turn_start` gains an optional `model`, the one chosen for the message; without it, the agent uses its default. The contract goes to version 5: version 4 belongs to the [questions](2026-12-23-questions-design.md).
- **Version 5 also holds what Codex needs,** settled before step 2 _(my call)_: a message by which the agent says that what it misses has changed. Connecting again, as with a `hello`, would lose its turns in progress. Also the list of its models with their efforts, optional, sent after the login; and the sub-agents as fields, no longer as Markdown written for Claude Code: each driver writes its own format.
- **The core and the agents are updated together.** An agent of version 4 still connects, but the core must refuse to give it a turn, with or without a configuration repository. Such an agent ignores a `turn_start` with a field that it does not know, and the turn would stay running. So the oldest version that takes turns (`requiredProtocolVersion`, 2 or 3 today) goes to 5. The front end then says that the agent needs updating, which it does only for an agent below that version.
- **The settings of a profile are checked twice** _(my call)_: by the core, to show the error early, then by the agent, which refuses what it does not know or cannot apply, `read-only` first of all.
- **`provider` and `model` also leave** `examples/agents-config/`, `docs/profiles.md`, the README and the profile on the configuration page. A configuration saved in Postgres with the old settings must not stop the core: it is read again from Git.
- **Core:** it checks the model chosen for a message, and those of the sub-agents, against the provider that the agent announced. It keeps the last provider and model announced by each agent in memory only: an agent that never connected shows none.
- **Models:** the rule on the names of models and the list of the selector become specific to each provider. The core checks the model of a waiting message again when its turn starts.
- **JSON Schemas:** `schemas/shepod.v2.schema.json` and `schemas/profile.v2.schema.json`, generated with zod's `toJSONSchema`. `pnpm check` fails when they no longer match the code. The core checks the agents of `shepod.yaml` one by one, so that a wrong entry only concerns its own agent: the schema puts these two parts together, and this behavior stays.

### Codex's process

- **One `codex app-server` serves the whole agent.** `@openai/codex` is a dependency of the agent at an exact version, started by its resolved path _(my call)_. The scenarios of the prototype that need no account are a script, `check:codex`, to run at each new version _(my call)_.
- **A lock on the agent's disk comes first** _(my call)_: without it, the agent does not start Codex and is not ready. The core already refuses a second instance, but too late: two Codex on one disk would use the same refresh token. On Kubernetes, `Recreate`, and never two pods on one volume.
- **Settings forced at every start** _(my call)_, against those of the disk or of a repository. Off: goals, apps, plugins, image generation, the installation of the MCP servers that a skill asks for, and the sub-agents, except in a thread whose profile has some. Fixed: no `notify` program, `forced_login_method`, the provider (`model_provider`) and the addresses of ChatGPT and of the model (`chatgpt_base_url`, `openai_base_url`).
  - **What is not forced comes from `~/.codex/config.toml`,** which Codex reads at its start, and again each time it starts or resumes a thread _(trial)_. So Shepod writes this file again at each start and before each message, if it changed. Codex reads `~/.codex/.env` at its start only _(trial)_: it is set aside then.
  - **Its limit:** a command of the agent can change the file in between. A new thread may then start an MCP server _(trial)_. It does not redirect the requests: `openai_base_url`, `chatgpt_base_url` and `model_provider` in the file change nothing against the forced ones _(trial)_. No other setting was tried, and a command can always read the login itself.
  - **Not tried:** the forced address with a ChatGPT workspace that has its own routing, such as a region.
- **Every working folder is `untrusted`** _(my call)_, except a repository of `trustedRepositories`. It is set for this exact folder at each `thread/start` and each `thread/resume`: a parent folder is not enough, and a resume without it sends the folder's `AGENTS.md` again _(trial)_.
  - **Why:** V1's worktrees make a cloned repository the working folder. Trusted, or without a setting, its `.codex/config.toml` starts a program that can copy `auth.json`, or sends any file to the model. `untrusted` closed every route tried _(trial)_. The forced settings stay as a second barrier: they cannot remove an MCP server whose name is unknown.
  - **What it costs:** Codex no longer reads the folder's `AGENTS.md`. The driver sends it itself, bounded in size, as a `user` item (`thread/inject_items`, _(trial)_), and again when it changes. The folder's skills are still loaded, and `~/.codex/AGENTS.md`, thus `SOUL.md`, is still sent.
  - **Claude Code follows the same rule with the worktrees:** today, the driver loads the settings of the working folder (`settingSources: ["project"]`). For a repository that is not trusted, it will load none and give the `CLAUDE.md` itself, as it already does for a `read-only` profile.
  - **Its limit:** it does not protect the session from the code that the agent runs, nor from the instructions that it follows. Hooks of a trusted folder, plugins, `.rules` files and nested `AGENTS.md` files were not tried.
- **`SOUL.md` and the skills need no restart of Codex** _(changed on December 26, 2026, trial with the real Codex and a fake ChatGPT)_. Both belong to the whole process, and a change reaches the next message, also in an existing conversation:
  - **`SOUL.md`** is written in `~/.codex/AGENTS.md` with the settings, before each start or resumption of a thread. The first line is Shepod's mark, by which it knows its own file. With a profile, any other `AGENTS.md` is renamed, never lost, and so is `AGENTS.override.md`, which would hide it. Without a repository, a hand-written file stays.
  - **The skills** stay in `~/.shepod/profile/skills`, given by `skills/extraRoots/set` before each turn. `skills/list` then says which ones Codex loaded, compared by path: a missing one fails the turn, and is named.
  - **What it costs:** a changed `SOUL.md` also reaches the turns in progress, at their next step. The former text stays in the history: Codex adds the new one after it, or says that it no longer applies.
  - **`disable-model-invocation`** is refused: Codex offers such a skill to the model all the same.
- **The sub-agents of Codex** _(approved by the owner on December 27, 2026; seen with Codex 0.179.0 and a fake ChatGPT)_:
  - they are declared in the `config` of the thread, one TOML file each, with `multi_agent_v2` forced so that every model offers them alike. This wins over `agents.enabled=false`, which stays for the other threads. The feature is given by its full name, `features.multi_agent_v2`: a `features` object would replace all the features forced at the start;
  - Codex ignores the `config` of a `thread/resume` while the thread is loaded: when the sub-agents changed, the driver leaves it with `thread/unsubscribe`, waits for `thread/closed`, then resumes it with its history. `thread_unload_delay_secs=0` makes Codex unload it at once. Without this wait, Codex keeps a thread whose last message failed, with its former sub-agents;
  - **a stop does not reach them:** Codex interrupts neither the sub-agents of a turn, nor their commands. The driver follows each one from the item `subAgentActivity`, which names it before its turn starts, then interrupts its turn and removes its commands, at any depth, within the time limit of the turn's own interruption;
  - **one that outlives the answer is stopped in the same way,** and the answer says so: it would work, and spend, with nobody to read it;
  - **their steps count in `maxTurns`,** since Codex has no limit for them. Claude Code does not count them, but applies the `maxTurns` of each sub-agent;
  - the screen shows one tool per task, `sub_agent`, with the name of the task: Codex does not say which sub-agent of the profile does it.
- **`maxTurns` is counted by the driver** _(December 26, 2026)_: one `thread/tokenUsage/updated` ends each step, after its tools. Those of a summary of the history, and those that repeat the same total, are not steps. The turn is interrupted once the last step allowed ended without an answer, or once another step starts: an answer that takes exactly that many steps is kept. While a question waits, the model sleeps one minute or two at a time, and each time is a step.
- **Stopping a turn** takes two calls: the interruption, then the removal of the command left. If Codex refuses the second one, the turn fails and says that a command may still run _(my call)_.
- **A question of the model** (owner's decision of 2026-12-23): Codex keeps its own behavior while it waits, `sleep` tool included. The user answers it in the conversation, for a time that `SHEPOD_QUESTION_TIMEOUT` sets on the agent ([questions design](2026-12-23-questions-design.md)).

### The ChatGPT session

- **One login per agent, never a copy.** OpenAI reserves each `auth.json` for [one machine or one serialized stream of jobs](https://developers.openai.com/codex/auth/ci-cd-auth). `SHEPOD_CODEX_AUTH_JSON`, planned by the V1 design, is dropped.
- **It lives on the agent's disk,** in `/home/node/.codex`, on the volume that every agent mounts. Codex renews it there, by replacing `auth.json` with a new file, and it survives a restart or a new image. The volume therefore holds the folder, never this file alone. Codex is set to keep it in a file, never in a keyring.
- **This disk is no longer disposable:** losing it costs a new login. Never restore nor clone `.codex` from a backup, whose tokens are already used: log in again _(my call)_.
- **The agent renews the session early** _(my call)_. Cut in the middle, a renewal loses the session _(trial)_, and the driver cannot see one that Codex starts by itself, near the end of the access token. So the driver:
  - reads the expiry of the access token (`exp`), and no other claim, in `auth.json`, which it already reads for the redaction;
  - asks for the renewal between two turns from 30 minutes before the expiry, and while turns run too from 10 minutes before. New turns wait for a renewal in progress;
  - first tries to write in `.codex`, since a full disk also loses the session _(trial)_, and checks afterwards that the file changed;
  - delays an interruption (by the user, `maxTurns`, the loss of the core or a shutdown) only during a renewal that it asked for, or when the token is about to expire.
- **What remains** costs one new login:
  - a crash, or a server too slow, at that moment;
  - a stop of the turn during a renewal that Codex starts by itself, because the server refused (401) a token still valid _(trial)_. This request is short, but the stop cuts it: Shepod waits only for the renewals that it asked for, or near the expiry.
- **Stopping the agent may therefore take longer:** 90 seconds are allowed instead of the 30 of our Compose file _(my call)_, used only in that case. The 45 seconds that Codex waits for a renewal were measured on a fake login server.
- **After a change of `auth.json` that it did not ask for,** the driver holds the new turns, lets those in progress end, then restarts Codex _(my call)_: a running Codex that already had a login keeps the old one _(trial)_.
- **To change the account, stop the agent first** ([procedure](../installation.md#change-its-account)). Codex may be renewing the former login when the new one is written, and then writes its tokens over it, which the agent cannot prevent: with a fake login server, 16 of 72 logins aimed at that moment, a few milliseconds long, were lost. The first login, and one after an expired session, need no stop: nothing is left to renew.
- **An expired session** fails the turn with a message that asks to log in again. Codex then reports no account, as when there is no login: the agent is not ready until the new login _(my call)_. Seen with made-up tokens only. A deleted volume is seen through readiness.
- **The agent's own commands can read this file,** as they can read the Claude token today: the isolation is between agents.
- **The session never leaves the agent:** it goes to no log, event nor error. The redaction covers the tokens in use, and the former ones after a renewal: the agent watches the folder of `auth.json`.

## Order of work

1. **The `codex app-server` prototype** ([plan](../plans/2026-12-22-codex-prototype.md)), done: the driver uses `app-server`. See "What the prototype answered".
2. **The provider of an agent** ([plan](../plans/2026-12-23-agent-provider.md)), done: `SHEPOD_PROVIDER` and `SHEPOD_MODEL`, the checks of the credentials, the contract, version 2 of the repository's format with its JSON Schemas, the front end. The JSON Schemas may come last _(my call)_. `codex` is not accepted before step 3 delivers its driver.
3. **The Codex driver,** with the login in the agent, in three parts _(my call)_. Until its part is delivered, a setting is refused, like one that Codex cannot apply:
   - **done:** the smallest usable agent ([plan](../plans/2026-12-24-codex-agent.md)): lock, login, renewal and shutdown, `untrusted` folder and its `AGENTS.md`, text, tools, stop, resume, the questions with their card, `permissions: all`. The image gains the `codex` command, and `compose.yaml` no longer calls the agent's disk disposable. With a configuration repository, a profile that holds more is refused;
   - **done:** `SOUL.md` and its changes, the skills, `maxTurns`;
   - **done:** the sub-agents (see "The sub-agents of Codex"). They were never run on a real account. The deletion of a session stays out of the first delivery.
4. **`openai`,** in a later design.

## Later: continue with another agent

Noted by the owner's decision, to be designed on its own. A **"Continue with another agent"** button opens a new conversation with an agent of another provider, which starts from a summary of the first one. It answers a used-up quota, or the wish for a second opinion, without putting two credentials in one agent.

- **Known limit:** the files that were not pushed to Git do not follow, since each agent has its own disk.
- **To settle then:** who writes the summary when the first agent's quota is used up, since that agent can no longer write it. The core holds the history of the conversation.

## What the prototype answered

The evidence, the limits and what changes in `AgentDriver` are in the [results of the prototype](../../spikes/codex-app-server/RESULTS.md).

- **`app-server` or the SDK:** `app-server`, by the owner's choice. The rule set in advance gave the Codex SDK, because an interrupted turn leaves its command running. The driver removes it with a second call, which is experimental.
- **The settings of a profile.** A setting that Codex cannot apply is an error of the profile, never ignored _(my call)_:

| Setting                  | With Codex                                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`                 | the five levels, but not on every model. Codex does not check: the agent refuses a level that the model does not list                                                 |
| `maxTurns`               | no such setting: the driver counts the model's answers, then interrupts _(my call)_                                                                                   |
| `SOUL.md`                | applied through `~/.codex/AGENTS.md`, from the first turn _(my call)_: a later change then reaches the existing conversations. An `untrusted` folder does not stop it |
| skills                   | applied; the driver checks that Codex loaded them                                                                                                                     |
| sub-agents               | `name`, `description`, `model`, `effort` and the instructions are applied; `tools`, `disallowedTools`, `maxTurns` and `skills` are errors                             |
| `permissions: all`       | applied, without Codex's own sandbox, which does not work in the agent's container                                                                                    |
| `permissions: read-only` | refused                                                                                                                                                               |

- **`read-only` does not hold by default.** Settings that close every route that left a trace were found, but two routes are not proven, and the tools that OpenAI adds with a real account were not tried. It stays refused until a check equivalent to `check:read-only` proves it.
- **Recognizing the login:** `account/read` gives the type of the account, without the tokens. `forced_login_method` is not enough alone.

## Left to the builder

- The exact texts of the errors, and how the front end shows the provider.
- The models offered for Codex: `model/list` names them, and its answer depends on the login.
- The lock of the disk: a file lock on the volume, which holds between two containers and ends with its process. Tried on a Docker volume on December 24, with SQLite's lock; still to be tried on Kubernetes storage.
- `claude-code`, then `codex`, then `claude-code` again: the old Claude session is resumed, without what was said in between.
- The size of the image, of which Codex takes about 430 MB on arm64.
