# Agent profiles and skills, from a Git repository

December 22, 2026 · design · approved by the project owner in the conversation. Points marked _(my call)_ are the builder's proposals. Reading the repository and pushing it to the agents is built (first step of "Delivery"); the agents' proposals are on hold. It comes right after the first conversation with Claude, and before GitHub access. It details the profiles of milestone 2a of the [V1 design](2026-12-18-v1-scope-design.md), and amends that design where the last section says so.

## Intent

Turn identical agents into specialists: a Java developer, a product owner, an SRE. Each deployed agent gets a **profile** (who it is, its model, its limits) and **skills** (what it knows how to do), written in a Git repository that the user versions and reviews. Changing a role requires neither a new image nor a restart. An agent can also propose to improve itself: the core turns its proposal into a pull request, which the user reviews. The [projects](2026-12-22-projects-design.md) will then give their tasks to these specialists.

## Goals

1. Git is the only source of truth: profiles, skills, and which agent uses which.
2. One file at the root of the repository, `shepod.yaml`, says for each agent which profile folder and which skill folders it uses. A folder can serve several agents.
3. The core downloads the repository and pushes to each agent its own profile and skills, and nothing about the others.
4. A pushed change applies to the next turn, in existing conversations too.
5. The application shows the configuration in use, read-only: the matrix, the profiles, the skills, the commit and the errors to fix. A "Fetch" button gets the latest version at once.
6. An agent can propose a change of its `SOUL.md`, skills or sub-agents, or new ones, through a pull request that the core opens. Nothing applies before the user merges it.

## Non-goals

- Editing a profile, a skill or the matrix in the front end.
- Several configuration repositories, or skills fetched from a marketplace or a plugin. Skills of other public repositories come later, see "Delivery".
- Webhooks: the core may not be reachable from the Git host.
- Codex profiles (milestone 3), GitHub access of the agents (next step), MCP servers in a profile.
- Choosing a profile per conversation: a profile belongs to an agent.
- Merging a proposal from Shepod, or automatically: the review happens on the Git host.
- Opening the request automatically on other hosts than GitHub now. The design plans for them (user's decision): GitLab merge requests, Forgejo and Gitea pull requests, and others, each added as a provider. Reading, and pushing the branch of a proposal, already work on any host.

## Anti-goals

- An agent that silently falls back to default settings because of a typo: a read-only agent would regain every right.
- A secret in the configuration repository: its content is stored in Postgres and sent to the model.
- The repository's token in a log, an error message, a URL or an agent.
- An agent that widens its own rights, or changes its configuration without a review.

## Approaches

**Who fetches the repository**

| Approach                                            | Trade-offs                                                                                                                                                         | Decision                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| The core fetches it and sends each agent its part   | One access to configure, one version for all, errors visible even when an agent is offline. The core must reach the Git host and hold an access to it              | **Chosen** (user's decision) |
| Each agent clones it                                | The core keeps no access to the Internet. A token per agent, every agent reads all the profiles, and two agents may run different versions                         | Not chosen                   |
| A folder mounted in the core (the V1 design's idea) | Nothing to fetch. A Kubernetes ConfigMap exposes files through symbolic links, which that design forbids, creates no subfolders by itself, and is limited to 1 MiB | Not chosen                   |

**Where the matrix is set**

| Approach                             | Trade-offs                                                                          | Decision                     |
| ------------------------------------ | ----------------------------------------------------------------------------------- | ---------------------------- |
| A file at the root of the repository | Versioned and reviewed like the rest. Changing a box takes a commit                 | **Chosen** (user's decision) |
| The front end, stored in Postgres    | Quicker to change. Assignments have no history, and Git is no longer the only truth | Not chosen                   |

**Who opens the pull request of a proposal**

| Approach                         | Trade-offs                                                                                                                                                                                                         | Decision                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| The core, at the agent's request | The agent has no access to the repository and does not see the other profiles. The core refuses what is out of bounds and validates the files first. It needs write access, and a small provider for each Git host | **Chosen** (user's decision) |
| The agent, with `git` and `gh`   | Nothing to build in the core. One write access per agent, each reads every profile, and only the review limits what it proposes                                                                                    | Not chosen                   |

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
│   │   ├── agents/reviewer.md
│   │   └── skills/release-notes/SKILL.md   # skill of this profile only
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
  demo:
    profile: profiles/dev-java # no other skill
```

- **Agent names** are those of `SHEPOD_CORE_TOKENS`. The file does not create agents: a name the core does not know is shown as a warning and blocks nothing.
- **`profile`** is required, **`skills`** is optional. Paths are relative to the root of the repository and cannot leave it.
- **A skill folder** is either one skill (it holds a `SKILL.md`) or a group, whose direct subfolders holding a `SKILL.md` are the skills. A skill added to a group later is given without touching `shepod.yaml`.
- **A profile's own `skills/` folder** is given without being listed in `shepod.yaml`. This is where an agent's new skills go, so creating one touches neither `shepod.yaml` nor the other profiles.
- **Two skills with the same name** for one agent are an error, never a silent choice. The same folder reached twice counts once.

### A profile

| File           | Content                                                                    |
| -------------- | -------------------------------------------------------------------------- |
| `profile.yaml` | the settings below; required                                               |
| `SOUL.md`      | identity, added to Claude Code's instructions; optional, 20,000 characters |
| `agents/*.md`  | sub-agents in Claude Code's format; optional                               |
| `skills/`      | skills of this profile only; optional                                      |

| Setting       | Values                                              | When absent |
| ------------- | --------------------------------------------------- | ----------- |
| `description` | what the agent is for, 200 characters               | none shown  |
| `provider`    | `claude`; `codex` comes with its driver             | error       |
| `model`       | the full name of a model, such as `claude-opus-5-6` | error       |
| `effort`      | `low`, `medium`, `high`, `xhigh` or `max`           | error       |
| `maxTurns`    | 1 to 1,000: steps of the model in one message       | no limit    |
| `permissions` | `all` or `read-only`                                | `all`       |

- **Nothing that runs a turn is implicit** (user's decision): without `provider`, `model` or `effort`, the agent takes no message. `model` is a full name, never an alias such as `opus`, which would change of model by itself.
- **An unknown setting is an error,** so that a typo does not disable a limit. `github` comes with GitHub access. `provider` is the V1 design's `sdk`, renamed by the user's decision.
- **Skills are checked leniently,** so that existing ones work as they are: a readable `SKILL.md` with a usable name and description; its other fields are left to Claude Code _(my call)_.
- **Sub-agents are checked strictly,** since a misspelled limit would give them every tool: only `name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `maxTurns` and `skills` are accepted. Hooks, MCP servers, a permission mode or any other field are errors _(my call)_.
- **A model name** is only checked for its format: a wrong name fails the turn, with the SDK's message.
- **When `maxTurns` is reached,** the turn fails with a message that says so; the conversation can go on.

_Removed on December 27, 2026: `permissions` no longer exists, and a profile that still has it is refused ([why](2026-12-27-read-only-design.md)). What this page says of it is kept as it was designed._

**`read-only`** means that the agent can run no command and write no file, **by any route**: tools, sub-agents, the hooks of a repository's settings, or commands embedded in a skill. It reads files and the web. A skill that needs a script does not work with it. An SRE agent is therefore not `read-only`, since it needs `kubectl`: its Kubernetes role is what limits it. A `read-only` agent can still propose a change: the core writes it, in a pull request.

### Fetching

| Variable of the core                                  | Content                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `SHEPOD_CONFIG_REPOSITORY_URL`                        | `https://` address, on any Git host _(my call)_; one holding credentials is refused                                |
| `SHEPOD_CONFIG_REPOSITORY_BRANCH`                     | the branch to follow, `main` by default                                                                            |
| `SHEPOD_CONFIG_REPOSITORY_PROVIDER`                   | who opens the requests: `github` is the only value for now; deduced for github.com, to set for a host of one's own |
| `SHEPOD_CONFIG_REPOSITORY_TOKEN`                      | secret, for a private repository or for proposals: a token limited to this repository                              |
| `SHEPOD_CONFIG_REPOSITORY_GITHUB_APP_ID`              | a GitHub App instead of the token, for github.com                                                                  |
| `SHEPOD_CONFIG_REPOSITORY_GITHUB_APP_INSTALLATION_ID` | the installation of this App on the repository                                                                     |
| `SHEPOD_CONFIG_REPOSITORY_GITHUB_APP_KEY`             | secret, the private key of this App                                                                                |

- **Without a URL,** nothing changes from today: every agent runs with the default settings. Any of the other variables without the URL stops the core at startup.
- **A token or a GitHub App, not both.** Reading is enough for everything except proposals, which need to push a branch and, on GitHub, to open pull requests. Without write access, everything else works; the first refused proposal says so to the agent, and the "Configuration" page shows it.
- **On GitHub, the App is recommended for proposals.** GitHub does not let the author of a pull request approve it: with the user's own token, the user would be that author.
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
| A deployed agent is not in `shepod.yaml`                                  | this agent cannot be chosen                                                     |
| The check fails: no answer, token refused, repository or branch not found | the last version stays in use, with a warning that gives the reason _(my call)_ |

Only a commit that was actually read can block an agent: an expired token does not stop them all. An error names the file and the setting, for example "`profiles/sre/profile.yaml`: `effort` must be low, medium, high, xhigh or max". It never quotes the content of a file.

A turn already running keeps its settings and its `SOUL.md`, but its skill files are updated under it, as when they are edited under Claude Code. A waiting turn takes the version in force when it starts, and fails with the error if there is none.

### What the agent receives

- **The core pushes the profile and its skills apart from the turns:** when the agent connects, then each time a new version changes something for this agent. A turn only names the configuration it must run with. Everything travels on the WebSocket the agent already keeps open; the agent never contacts the repository.
- **The agent installs them on its disk, where they stay,** like Claude Code's own folder: `~/.shepod/profile/` holds `SOUL.md`, `skills/` and `agents/`. They are found again after a restart of the agent, if its disk is kept. Nothing else belongs in `~/.shepod/`, and each agent needs a home folder of its own.
- **A content travels only when the agent does not hold it,** since an agent may run on a VPS with a slow or unstable connection. Each file comes with the digest of its content, and the agent's `hello` gives the digests of what is on its disk. The settings and `SOUL.md`, which are small, come with each configuration message _(my call)_. An agent that lacks a content or a configuration closes the connection, and its next `hello` settles it.
- **The protocol gets a new version.** Once a repository is configured, an agent of an older version gets no turn and shows as "needs updating": it would ignore the restrictions.
- **Before each turn, the agent puts its files back as Git has them** _(my call)_: Git stays the source of truth, and a change made by an agent lasts until the next turn at most. The turns that run in parallel share these files.
- **The agent checks that Claude Code loaded everything:** at the start of each turn, Claude Code announces its skills and its sub-agents. The turn fails, naming what is missing, rather than going on without it. A skill hidden from the user (`user-invocable: false`) is not announced, so it is not checked.
- **Order of the instructions:** Claude Code's own, then `SOUL.md`, then the repository's `CLAUDE.md`.
- **A changed `SOUL.md` reaches existing conversations only with `snapshot: false`** in the SDK's `systemPrompt`: by default, the SDK records the instructions at the first message and ignores later ones. Accepted cost: after such a change, the conversation's prompt cache is rebuilt and the model's earlier reasoning is dropped. A test resumes a conversation with a changed `SOUL.md`.
- **Files keep their content and their executable bit,** since a skill can hold scripts or images.
- **Each turn records its commit,** and the API gives it, so that a behavior can be traced back to a version.

### Proposing a change

```
Git ───fetch───▶ core ──profile + skills──▶ agent
 ▲                │ ◀─────propose_change─────┘
 └──pull request──┘   the user reviews and merges, then the core fetches
```

1. The agent calls the harness tool **`propose_change`** with a title, a reason and the files to write or delete. It does so when the user asks, or by itself when it has learned something durable _(my call)_. Its instructions give the paths of its own files in the repository.
2. The core checks the scope, applies the change to the commit of the turn, and validates the result for every agent it affects, with the same rules as a fetch. If something is wrong, the tool gives the error to the agent, which can correct it.
3. The core pushes a branch `shepod/<agent>/<id>` with Git, then the provider of the Git host opens the pull request, or its equivalent. It names the agent, the conversation's id, the reason and **the other agents that use the changed files**. It never copies the conversation.
4. The conversation shows the link of the request or, without a provider, the name of the branch, from which the user opens the request. The agent goes on with its current configuration.

| An agent may propose                                     | It may never propose                                |
| -------------------------------------------------------- | --------------------------------------------------- |
| its profile's `SOUL.md`                                  | `profile.yaml`, hence its model and its permissions |
| its profile's `skills/` and `agents/`, new ones included | `shepod.yaml`                                       |
| a change in a shared skill it uses                       | another profile, a skill it does not use            |

- **The core enforces this scope** from the agent's connection, never from a name given in the request. A path with `..` or a symbolic link is refused.
- **A sub-agent never has more rights than its agent:** `permissions` applies to both, so proposing one widens nothing. The pull request points out any change of a sub-agent's `tools` or `disallowedTools`.
- **Two agents that share a profile** share its `SOUL.md`, its skills and its sub-agents: the pull request names both.
- **A second proposal from the same conversation** updates its pull request while it is open.
- **Bounds** _(my call)_: text files only, 256 KiB per proposal, 5 open proposals per agent.
- **If the followed branch changed meanwhile,** the pull request may show a conflict. The core does not resolve it: the user closes it or asks the agent again.
- **The core never merges,** and never pushes to the followed branch.
- **If the Git host fails,** the tool says so, and nothing is retried in the background.

**Git does almost everything; only opening the request depends on the host** (user's decision). Fetching, checking the scope, validating and pushing the branch are the same everywhere. A provider holds the rest, and nothing else:

- open the request, update its title and description, and read its state: open, merged or closed;
- the address of its page, and what the host calls it ("pull request", "merge request"), for the front end and the agent;
- a way to authenticate of its own, when there is one: the GitHub App. A token works everywhere.

**Without a provider,** the proposal is still pushed. Its title, reason and affected agents are in the commit message, and the "Configuration" page shows the branch as "to open on your Git host" _(my call)_. The proposal is over when its commit is in the followed branch or when its branch is deleted.

**The interface is general from the first version** (user's decision), even though only GitHub implements it:

```ts
interface GitHostProvider {
  /** What the host calls a request: "pull request", "merge request". */
  readonly requestName: string;
  /** What Git needs to fetch and push: a token, or one the provider creates and renews. */
  gitCredentials(): Promise<GitCredentials>;
  openRequest(request: {
    branch: string;
    target: string;
    title: string;
    description: string;
  }): Promise<HostRequest>;
  updateRequest(id: string, change: { title: string; description: string }): Promise<HostRequest>;
  readRequest(id: string): Promise<HostRequest>;
}

/** The state is "open", "merged" or "closed", whatever the host calls it. */
type HostRequest = { id: string; url: string; state: RequestState };
```

- **A provider receives the repository's full address,** never an `owner/name` pair: GitLab nests its groups, and a host of one's own has its own API address, deduced from it.
- **The `id` is an opaque text** that only the provider understands.
- **The rest of the core knows only this interface.** The protocol, the tables and the front API say "proposal" and carry no field of one host.
- **Adding a host** takes one file for the provider, one entry in the list of providers (a new value of `SHEPOD_CONFIG_REPOSITORY_PROVIDER`), its own variables if it needs any, and the conformance suite run against it. No change in the agents, the protocol, the tables or the front end.
- **Before it is frozen,** the interface is compared with the APIs of GitLab and Forgejo, since GitHub alone would not show what is specific to it _(my call)_. The names above may change then, not the principle.
- **The agents' own access to code repositories** (milestone 4a) is planned for github.com only. Its design should start from the same idea of a provider.

### What the user sees

A read-only "Configuration" page, in two tabs: what the repository holds, and the agents that the core knows. The [design of the tabs](2026-12-22-configuration-tabs-design.md) replaces the single table first planned here.

- **"Fetch"** runs a check at once, then says whether a new version was found, nothing changed, or why it failed.
- **Clicking an agent** shows its settings, its `SOUL.md` as sanitized Markdown, and its skills: name, description and `SKILL.md`.
- **Proposals:** the page lists the open ones with their agent, title and link. Their state is refreshed with each check of the repository.
- **The agent's card** on "New conversation" shows its description and its model, or why it cannot be chosen.
- If the design has no such page, it is drawn there before it is built.

### Security

**Whoever can push to the followed branch controls the agents,** and what they run with their secrets. The documentation says to protect it on the Git host: a pull request and an approval required, with no exception for the core's token or App. An agent that has its own Git access must not be given this repository, or it would bypass the scope above.

**The review is what protects against a harmful proposal.** A text read on the web or in a repository can push an agent to propose a dangerous skill, scripts included. Once merged, a skill runs with the rights of every agent that uses it, which is why the pull request names them.

The core now reaches the Internet, which the V1 design avoided. On Kubernetes, its network rule opens HTTPS to the Git host only, or to the Internet when the network plugin cannot filter by name. The core still sees neither the model credentials nor the agents' GitHub access.

## Tests

- Reading and validating are tested on folders, without a network; fetching, against a local Git repository served by the test; the storage, against a real Postgres.
- The providers share one conformance suite, run for GitHub against a fake API. Proposals are tested with a fake provider and a local Git repository: each line of the scope table, a new skill, an invalid file, a second proposal, the limit, a host without a provider, an access without write permission.
- `read-only` is tested on each route: tool, sub-agent, repository hook, command embedded in a skill.
- A real run: two agents with different profiles that share a skill, a change pushed between two turns, an invalid commit then its fix, the Git host cut off then the core restarted, a private repository, a proposal merged then used at the next turn. Then the token and the key are searched for in the logs of every container: none.

## Delivery

1. **Read and push:** fetching, `shepod.yaml`, profiles and skills (a profile's own included), the "Configuration" page.
2. **Skills of other public repositories** (user's decision): the core will download them too, and push them like the others. To be designed.
3. **Propose, on hold** (user's decision): for now the core only reads the repository, and nothing changes it from Shepod. Git stays in the core for this step too: an agent that held a write access could rewrite its own rights. It covers `propose_change`, the provider interface with GitHub, and the display of the proposals. It needs nothing from the agents' own GitHub access (milestone 4a).

Each step is a pull request of its own, useful alone.

## What this amends in the V1 design

- Profiles come from a Git repository, no longer from a `profiles/<agent>/` folder mounted in the core; the ConfigMap goes away.
- A profile's `skills/` folder holds only its own skills; `shepod.yaml` assigns the shared ones.
- The core reaches the Git host, and holds an access to the configuration repository only: to read, and to write when proposals are wanted.
- `propose_change` joins the harness tools `show_file` and `ask_user`. It is a request from an agent to the core, so it brings that part of the request → response layer of milestone 2b.
- The agent keeps its profile on its disk, in `~/.shepod/profile/`. Its `/readyz` still requires `SHEPOD_CLAUDE_OAUTH_TOKEN`, until a second SDK exists.

## Left to the builder

To check first against the installed Claude SDK, since its documentation does not settle them:

- whether `tools` limits sub-agents too;
- whether `disableAllHooks` and `disableSkillShellExecution` are honored when given through the SDK's `settings` option. If one route of `read-only` cannot be closed, the builder comes back to the owner instead of shipping a partial `read-only`;
- the profile and the skills can be loaded as a local plugin (`plugins`), which prefixes the names of the skills with the plugin's.

Free choices: how the core fetches (Git binary or library) and where it keeps its working copy, given its read-only disk; the exact routes, tables and time limits; the encoding of the files in the protocol; the visual details of the page.
