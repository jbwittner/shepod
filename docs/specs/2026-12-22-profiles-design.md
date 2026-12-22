# Agent profiles and skills, from a Git repository

December 22, 2026 · design · approach approved by the project owner in the conversation, document to be approved. Points marked _(my call)_ are the builder's proposals. Not built yet: it comes right after the first conversation with Claude, and before GitHub access. It details the profiles of milestone 2a of the [V1 design](2026-12-18-v1-scope-design.md), and amends that design where the last section says so.

## Intent

Turn identical agents into specialists: a Java developer, a product owner, an SRE. Each deployed agent gets a **profile** (who it is, its model, its limits) and **skills** (what it knows how to do), written in a Git repository that the user versions and reviews. Changing a role requires neither a new image nor a restart. The [projects](2026-12-22-projects-design.md) will then give their tasks to these specialists.

## Goals

1. Git is the only source of truth: profiles, skills, and which agent uses which.
2. One file at the root of the repository, `shepod.yaml`, says for each agent which profile folder and which skill folders it uses. A folder can serve several agents.
3. The core downloads the repository and pushes to each agent its own profile and skills, and nothing about the others.
4. A pushed change applies to the next turn, in existing conversations too.
5. The application shows the configuration in use, read-only: the matrix, the profiles, the skills, the commit and the errors to fix. A "Fetch" button gets the latest version at once.

## Non-goals

- Editing a profile, a skill or the matrix in the front end.
- Several configuration repositories, or skills fetched from another repository, a marketplace or a plugin.
- Webhooks: the core may not be reachable from the Git host.
- Codex profiles (milestone 3), GitHub access of the agents (next step), MCP servers in a profile.
- Choosing a profile per conversation: a profile belongs to an agent.
- Agents that propose changes to their own profile and skills: planned for later, see "Later".

## Anti-goals

- An agent that silently falls back to default settings because of a typo: a read-only agent would regain every right.
- A secret in the configuration repository: its content is stored in Postgres and sent to the model.
- The repository's token in a log, an error message, a URL or an agent.

## Approaches

**Who fetches the repository**

| Approach                                            | Trade-offs                                                                                                                                                         | Decision                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| The core fetches it and sends each agent its part   | One access to configure, one version for all, errors visible even when an agent is offline. The core must reach the Git host and hold a read-only token            | **Chosen** (user's decision) |
| Each agent clones it                                | The core keeps no access to the Internet. A token per agent, every agent reads all the profiles, and two agents may run different versions                         | Not chosen                   |
| A folder mounted in the core (the V1 design's idea) | Nothing to fetch. A Kubernetes ConfigMap exposes files through symbolic links, which that design forbids, creates no subfolders by itself, and is limited to 1 MiB | Not chosen                   |

**Where the matrix is set**

| Approach                             | Trade-offs                                                                          | Decision                     |
| ------------------------------------ | ----------------------------------------------------------------------------------- | ---------------------------- |
| A file at the root of the repository | Versioned and reviewed like the rest. Changing a box takes a commit                 | **Chosen** (user's decision) |
| The front end, stored in Postgres    | Quicker to change. Assignments have no history, and Git is no longer the only truth | Not chosen                   |

## Design

### The repository

Only `shepod.yaml` has a fixed place. The other folders are wherever the file says, so an existing repository of skills can be used without reorganizing it.

```
my-shepod-config/
├── shepod.yaml
├── profiles/
│   ├── dev-java/
│   │   ├── profile.yaml
│   │   ├── SOUL.md
│   │   └── agents/reviewer.md
│   └── sre/…
└── skills/
    ├── java/
    │   ├── conventions/SKILL.md
    │   └── migrations/SKILL.md
    └── user-stories/SKILL.md
```

```yaml
# shepod.yaml
version: 1
agents:
  dev-java:
    profile: profiles/dev-java
    skills: [skills/java]
  po:
    profile: profiles/po
    skills: [skills/user-stories]
  demo: {} # default settings, no skill
```

- **Agent names** are those of `SHEPOD_CORE_TOKENS`. The file does not create agents: a name the core does not know is shown as a warning and blocks nothing.
- **`profile`** and **`skills`** are both optional. Paths are relative to the root of the repository and cannot leave it.
- **A skill folder** is either one skill (it holds a `SKILL.md`) or a group, whose direct subfolders holding a `SKILL.md` are the skills. A skill added to a group later is given without touching `shepod.yaml`.
- **Two skills with the same name** for one agent are an error, never a silent choice. The same folder reached twice counts once.

### A profile

| File           | Content                                                                    |
| -------------- | -------------------------------------------------------------------------- |
| `profile.yaml` | the settings below; required                                               |
| `SOUL.md`      | identity, added to Claude Code's instructions; optional, 20,000 characters |
| `agents/*.md`  | sub-agents in Claude Code's format; optional                               |

| Setting       | Values                                        | When absent   |
| ------------- | --------------------------------------------- | ------------- |
| `description` | what the agent is for, 200 characters         | none shown    |
| `model`       | a model name or alias of the SDK              | SDK's default |
| `effort`      | `low`, `medium`, `high`, `xhigh`, `max`       | SDK's default |
| `maxTurns`    | 1 to 1,000: steps of the model in one message | no limit      |
| `permissions` | `all` or `read-only`                          | `all`         |

- **An unknown setting is an error,** so that a typo does not disable a limit. `sdk` and `github` come with Codex and GitHub access.
- **Skills are checked leniently,** so that existing ones work as they are: a readable `SKILL.md` with a usable name and description; its other fields are left to Claude Code _(my call)_.
- **Sub-agents are checked strictly,** since a misspelled limit would give them every tool: only `name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `maxTurns` and `skills` are accepted. Hooks, MCP servers, a permission mode or any other field are errors _(my call)_.
- **A model name** is only checked for its format: a wrong name fails the turn, with the SDK's message.
- **When `maxTurns` is reached,** the turn fails with a message that says so; the conversation can go on.

**`read-only`** means that the agent can run no command and write no file, **by any route**: tools, sub-agents, the hooks of a repository's settings, or commands embedded in a skill. It reads files and the web. A skill that needs a script does not work with it. An SRE agent is therefore not `read-only`, since it needs `kubectl`: its Kubernetes role is what limits it.

### Fetching

| Variable of the core              | Content                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `SHEPOD_CONFIG_REPOSITORY_URL`    | `https://` address, on any Git host _(my call)_; one holding credentials is refused |
| `SHEPOD_CONFIG_REPOSITORY_BRANCH` | the branch to follow, `main` by default                                             |
| `SHEPOD_CONFIG_REPOSITORY_TOKEN`  | secret, only for a private repository: read-only, limited to this repository        |

- **Without a URL,** nothing changes from today: every agent runs with the default settings. The branch or the token without the URL stops the core at startup.
- **The core checks the branch** at startup, every minute, and when the user clicks "Fetch". It does not check again while a check is running.
- **Everything in one version comes from one commit.** The core reads it, validates it, then replaces the previous version in a single step.
- **The last version read is stored in Postgres,** errors included. When the Git host does not answer, the core keeps it, even after a restart, and the front end shows since when the check fails.
- **If nothing was ever read,** no agent can be chosen: "The configuration repository has not been read yet".
- **Bounds** _(my call)_: 1 MiB and 200 files of profile and skills per agent, and a time limit on each check.
- **A symbolic link or a submodule** in a folder in use is an error that names it.

### Errors

The rule: what Git says applies, and an agent whose configuration is wrong **stops taking messages** rather than running with other settings.

| Case                                                                      | Effect                                                                          |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `shepod.yaml` missing or invalid as a whole                               | no agent can be chosen                                                          |
| An agent's entry, profile or skill is wrong or missing                    | this agent only cannot be chosen; its card gives the error                      |
| A deployed agent is not in `shepod.yaml`                                  | this agent cannot be chosen; `demo: {}` accepts defaults                        |
| The check fails: no answer, token refused, repository or branch not found | the last version stays in use, with a warning that gives the reason _(my call)_ |

Only a commit that was actually read can block an agent: an expired token does not stop them all. An error names the file and the setting, for example "`profiles/sre/profile.yaml`: `effort` must be low, medium, high, xhigh or max". It never quotes the content of a file.

A turn already running continues with the version it started with. A waiting turn takes the version in force when it starts, and fails with the error if there is none.

### What the agent receives

- **The core pushes the profile, its skills and the commit with each turn;** the agent never contacts the repository. They travel in the message that starts the turn, on the WebSocket the agent already keeps open: no download link, no stream, since the 1 MiB bound keeps that message small _(my call)_. The protocol therefore gets a new version. Once a repository is configured, an agent of an older version gets no turn and shows as "needs updating": it would ignore the restrictions.
- **The agent writes them in a folder made for this turn,** outside the conversation's folder, and deletes it afterwards. Two turns in parallel never share it, and a change made by an agent does not survive the turn.
- **Order of the instructions:** Claude Code's own, then `SOUL.md`, then the repository's `CLAUDE.md`.
- **A changed `SOUL.md` reaches existing conversations only with `snapshot: false`** in the SDK's `systemPrompt`: by default, the SDK records the instructions at the first message and ignores later ones. Accepted cost: after such a change, the conversation's prompt cache is rebuilt and the model's earlier reasoning is dropped. A test resumes a conversation with a changed `SOUL.md`.
- **Files keep their content and their executable bit,** since a skill can hold scripts or images.
- **Each turn records its commit,** and the API gives it, so that a behavior can be traced back to a version.

### What the user sees

A read-only "Configuration" page:

```
Configuration     github.com/me/my-shepod-config · main @ 3f2a91c · checked 20 s ago   [Fetch]

Agent      Profile             skills/java   skills/user-stories
dev-java   profiles/dev-java        ✓
po         profiles/po                                ✓
sre        profiles/sre        ⚠ profiles/sre/profile.yaml: `effort` must be low, medium…
demo       default settings
```

- **"Fetch"** runs a check at once, then says whether a new version was found, nothing changed, or why it failed.
- **Clicking an agent** shows its settings, its `SOUL.md` as sanitized Markdown, and its skills: name, description and `SKILL.md`.
- **The agent's card** on "New conversation" shows its description and its model, or why it cannot be chosen.
- If the design has no such page, it is drawn there before it is built.

### Security

**Whoever can push to the followed branch controls the agents,** and what they run with their secrets. The documentation says to protect this branch, above all when an agent can write to this repository: otherwise it could change its own profile.

The core now reaches the Internet, which the V1 design avoided. On Kubernetes, its network rule opens HTTPS to the Git host only, or to the Internet when the network plugin cannot filter by name. The core still sees neither the model credentials nor the agents' GitHub access.

## Later: agents that improve themselves

The owner wants agents to be able, eventually, to propose an improvement of their `SOUL.md` or skills, and to create skills, **through a pull request** on the configuration repository. It comes after GitHub access and gets its own design. What is already known:

- **The path stays the same:** the agent opens a pull request, the user reviews and merges it, the core fetches it, and the next turn uses it. An agent never changes its own configuration directly, and the copy it receives stays disposable.
- **What this version prepares:** each turn carries the commit, and the core knows the path of every folder it sends. Telling the agent where its files come from will be a small addition.
- **What will have to be settled:**
  - the access: the agent will need to write to this repository, so the followed branch must require a review that the agent cannot give;
  - the identity: GitHub does not let the author of a pull request approve it. With the user's own PAT, the user would be that author; a GitHub App gives the agent its own identity;
  - what an agent may propose: its own files only, or also shared skills, `permissions` and `shepod.yaml`;
  - the confidentiality: an agent that clones this repository reads the profiles of the others;
  - a trap to avoid: text read on the web or in a repository could push an agent to propose a harmful skill. The review is the protection, so the change must be easy to read.

## Tests

- Reading and validating are tested on folders, without a network; fetching, against a local Git repository served by the test; the storage, against a real Postgres.
- `read-only` is tested on each route: tool, sub-agent, repository hook, command embedded in a skill.
- A real run: two agents with different profiles that share a skill, a change pushed between two turns, an invalid commit then its fix, the Git host cut off then the core restarted, a private repository. Then the token is searched for in the logs of every container: none.

## What this amends in the V1 design

- Profiles come from a Git repository, no longer from a `profiles/<agent>/` folder mounted in the core; the ConfigMap goes away.
- A profile no longer holds its skills: `shepod.yaml` assigns them.
- The core reaches the Git host, and holds a read-only token for the configuration repository.
- The agent does not keep its last profile on its disk. Its `/readyz` still requires `SHEPOD_CLAUDE_OAUTH_TOKEN`, until a second SDK exists.

## Left to the builder

To check first against the installed Claude SDK, since its documentation does not settle them:

- whether `tools` limits sub-agents too;
- whether `disableAllHooks` and `disableSkillShellExecution` are honored when given through the SDK's `settings` option. If one route of `read-only` cannot be closed, the builder comes back to the owner instead of shipping a partial `read-only`;
- the profile and the skills can be loaded as a local plugin (`plugins`), which prefixes the names of the skills with the plugin's.

Free choices: how the core fetches (Git binary or library) and where it keeps its working copy, given its read-only disk; the exact routes, tables and time limits; the encoding of the files in the protocol; the visual details of the page.
