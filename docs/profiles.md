# Profiles and skills

One Git repository says who your agents are and what they know. Push a change: it applies from the next message, without a restart.

```mermaid
flowchart LR
    you["You"] -->|"merge"| git[("Git repository")]
    git -->|"read every minute"| core["Core"]
    core -->|"its part only"| dev["demo"]
    core -->|"its part only"| res["researcher"]
```

Without a repository, every agent keeps the default settings.

## Start from the example

[`examples/agents-config`](../examples/agents-config/) is a complete repository. From a clone of Shepod:

```bash
cp -R examples/agents-config ../my-agents
cd ../my-agents
git init -b main && git add . && git commit -m "feat: describe my agents"
```

1. Push it to a **private** repository of yours, on any Git host.
2. **Protect its `main` branch.** Whoever can push to it controls your agents, and what they run with their secrets.
3. Give no agent write access to it, and never write a secret in it.

Then, in the `.env` of your installation:

```bash
SHEPOD_CONFIG_REPOSITORY_URL=https://github.com/me/my-agents.git
SHEPOD_CONFIG_REPOSITORY_TOKEN=<the token>
```

```bash
docker compose up -d
```

- **The token** only needs to read this repository. On GitHub: a fine-grained token, with "Contents: Read-only". A public repository needs none.
- **Another branch** than `main`: `SHEPOD_CONFIG_REPOSITORY_BRANCH`.
- **An older installation:** [update it](installation.md#stop-update-remove) first. The core refuses an agent that is too old, which then shows as "offline".

The "Configuration" page has two tabs:

- **Repository:** the version in use, the agents of `shepod.yaml` with their profile, and the skills with the agents that use them. An agent that this Shepod does not have is marked "unused", which is normal when several Shepods share the repository. A skill of `skills/` that no agent uses is marked "unused". "Fetch" reads the repository at once.
- **Connected agents:** the agents of this Shepod only, online or not, with their state and what the repository has against them.

## `shepod.yaml`

The only file with a fixed place. It gives each agent its folders:

```yaml
version: 2
agents:
  demo:
    profile: profiles/developer
    skills: [skills/engineering] # a group: every skill of the folder
  researcher:
    profile: profiles/researcher
    skills: [skills/writing/decision-note] # a single skill
```

- **List every agent.** One that is missing takes no message.
- **Use the names of `SHEPOD_CORE_TOKENS`.** This file creates no agent: [add it](installation.md#add-an-agent) first.
- **Share folders freely:** several agents can use the same ones.
- **Give each skill its own name:** two with the same name for one agent are an error.

## The profile

| File           | Content                                                  | Required |
| -------------- | -------------------------------------------------------- | -------- |
| `profile.yaml` | the settings below                                       | yes      |
| `SOUL.md`      | who the agent is, 20,000 characters at most              | no       |
| `agents/*.md`  | its sub-agents, in Claude Code's format                  | no       |
| `skills/`      | skills of this profile only, not listed in `shepod.yaml` | no       |

```yaml
description: Compares options and cites its sources
effort: medium
maxTurns: 60
```

| Setting       | Values                                    | Default  |
| ------------- | ----------------------------------------- | -------- |
| `effort`      | `low`, `medium`, `high`, `xhigh`, `max`   | required |
| `description` | shown on the agent's card, 200 characters | none     |
| `maxTurns`    | steps for one message, from 1 to 1,000    | no limit |

**No setting limits what an agent may do in its container:** `permissions` no longer exists, and a profile that still has it is refused. What limits an agent is [around it](installation.md#what-an-agent-can-do): its container, its secrets and its network. A `SOUL.md` that forbids something guides the model, and guarantees nothing.

> [!CAUTION]
> A Claude agent also loads the `.claude/` folder at the root of the conversation's folder, whose settings can steal its token. See [what an agent can do](installation.md#what-an-agent-can-do).

### What each provider applies

| Setting       | `claude-code` | `codex` |
| ------------- | ------------- | ------- |
| `effort`      | yes           | yes     |
| `description` | yes           | yes     |
| `maxTurns`    | yes           | yes     |
| `SOUL.md`     | yes           | yes     |
| skills        | yes           | yes     |
| sub-agents    | yes           | partly  |

A `codex` agent whose profile has a sub-agent with `tools`, `disallowedTools`, `maxTurns` or `skills`, **takes no message**: Codex cannot apply them, and a limit is never ignored. Its card names the setting, as in `Codex agents cannot apply maxTurns of the sub-agent code-reviewer yet.` Give it a profile of its own, such as [`codex-developer`](../examples/agents-config/profiles/codex-developer/profile.yaml).

With `codex`, also:

- **A skill with `disable-model-invocation`** is refused in the same way: Codex would use it by itself all the same.
- **A question that waits for you** uses up about one step of `maxTurns` per minute: the model looks again for your answer.
- **`~/.codex/AGENTS.md` belongs to Shepod,** which writes the `SOUL.md` there. A file of yours is renamed to `AGENTS.md.before-shepod`, never lost.

### The model

A profile names no model, and no provider. Both belong to the agent: its [`SHEPOD_PROVIDER` and `SHEPOD_MODEL`](configuration.md#provider-and-model) variables.

- **The default** is `SHEPOD_MODEL`.
- **The message bar** can choose another model for a conversation, from the next message; its first choice follows the default again.
- **A sub-agent** may name its own `model`. One of another provider, such as a `gpt-…` model for a `claude-code` agent, is refused: the agent takes no message. Without `model`, it uses the conversation's one.

The effort stays the one of the profile.

### A sub-agent

```markdown
---
name: code-reviewer
description: Reviews a change before it is delivered.
tools: Read, Grep, Glob
maxTurns: 30
---

You review a change that someone else wrote.
```

Fields allowed: `name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `maxTurns`, `skills`. No value may hold `---`.

The two providers do not run them alike:

|                                                      | `claude-code`            | `codex`                                             |
| ---------------------------------------------------- | ------------------------ | --------------------------------------------------- |
| Fields applied                                       | all                      | `name`, `description`, `model`, `effort`            |
| Its steps count in the profile's `maxTurns`          | no: give it its own      | yes, with those of its agent                        |
| Its agent answers without waiting for it             | never: the agent waits   | Shepod stops it, and the answer says so             |
| Shown on the screen                                  | the tool that started it | one line per task, with the name given by the agent |
| [Its work](interface.md#follow-the-work), on a click | its task and its steps   | its steps                                           |

With `codex`, also:

- **Three sub-agents at most** work at once. Codex refuses another one, and tells its agent.
- **Codex brings sub-agents of its own,** which the agent may use as soon as its profile has one. Without a sub-agent in the profile, it can use none.
- **A sub-agent cannot ask you a question,** and may not know the `AGENTS.md` of the folder: tell it to read this file. It does read the `SOUL.md` of its agent.
- **The model and the effort** of a sub-agent are those of its file, or else those of the message: its agent cannot choose others.
- **If the network is lost while the agent waits for a sub-agent,** the message may fail later than the usual two minutes.
- **A few names are refused,** such as `enabled` or `max_depth`: Codex keeps them for its settings.

## A skill

A folder with a `SKILL.md`, and any files it needs:

```markdown
---
name: commit-messages
description: Use when writing a Git commit message.
---

Follow Conventional Commits: `<type>: <what changes for the user>`.
```

The model chooses a skill from its `description`: **say when to use it**, not what it contains.

## In your editor

The first line of each YAML file of the example names its [JSON Schema](../schemas/). Keep it: an editor that reads it, such as VS Code with the YAML extension, completes the settings and marks an unknown one or a wrong value before you commit.

**The core remains the only judge.** A file without any mark can still be refused: the schemas see neither a missing folder, nor a path that leaves the repository, nor the number of agents, nor the headers of the skills and sub-agents. The "Configuration" page says why.

## From version 1

Version 1 named the provider and the model in each `profile.yaml`. The core now reads version 2 only:

1. Give each agent its [`SHEPOD_PROVIDER` and `SHEPOD_MODEL`](configuration.md#provider-and-model) variables, then remove `provider` and `model` from every `profile.yaml`.
2. Write `version: 2` in `shepod.yaml`.
3. For [your editor](#in-your-editor), add this first line to `shepod.yaml`:

   ```yaml
   # yaml-language-server: $schema=https://raw.githubusercontent.com/jbwittner/shepod/main/schemas/shepod.v2.schema.json
   ```

   and this one to every `profile.yaml`:

   ```yaml
   # yaml-language-server: $schema=https://raw.githubusercontent.com/jbwittner/shepod/main/schemas/profile.v2.schema.json
   ```

Update Shepod itself [in this order](installation.md#update-to-the-provider-of-an-agent): the core, the agents, then this repository.

## When something is wrong

An agent whose configuration is wrong **stops**, rather than running with other rights than yours.

| Problem                                                  | Effect                                    |
| -------------------------------------------------------- | ----------------------------------------- |
| `shepod.yaml` missing or invalid                         | no agent takes a message                  |
| a profile or a skill is wrong, or has an unknown setting | only its agents stop; their card says why |
| the Git host does not answer, or refuses the token       | the last version read stays in use        |
| the repository was never read                            | no agent takes a message until it is      |
| the provider did not load a skill or a sub-agent         | the message fails, and names it           |

## Good to know

- **Do not edit `~/.shepod/profile/`** in an agent: its files are put back before each message.
- **A message in progress** keeps its settings; the files of its skills are updated under it. With Claude, it also keeps its `SOUL.md`; with Codex, a new one applies from its next step.
- **`user-invocable: false`** skills are not checked with Claude: Claude Code does not announce them.
- **Limits:** 1 MiB and 200 files per agent; 64 KiB for `shepod.yaml`, a `profile.yaml` or a header; 200 MB for the whole last commit with Docker Compose.
- **No symbolic link or submodule** in a folder in use.
- **A host with its own certificate authority:** in the `core` service, mount the certificate and set `GIT_SSL_CAINFO` to its path.

The reasons are in the [design](specs/2026-12-22-profiles-design.md).
