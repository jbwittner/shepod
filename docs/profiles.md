# Profiles and skills

A Git repository of yours can give each agent a **profile** (who it is, its model, its limits) and **skills** (what it knows how to do). The core reads it and sends each agent its own part, when it connects and when it changes. The agent installs it on its disk, in `~/.shepod/profile/`: `SOUL.md`, `skills/` and `agents/`. Do not edit these files there: the agent puts them back as Git has them before each message. A pushed change applies from the next message, in existing conversations too, without a restart. The reasons are in the [design](specs/2026-12-22-profiles-design.md).

Without a repository, every agent keeps the default settings.

## Protect the repository first

**Whoever can push to the followed branch controls the agents,** and what they run with their secrets. Before you connect the repository:

- protect its branch on your Git host: a pull request and an approval for every change;
- never write a secret in it: its content is stored in Postgres and sent to the model;
- give no agent write access to it.

## Write the repository

```
my-shepod-config/
├── shepod.yaml
├── profiles/
│   ├── dev-java/
│   │   ├── profile.yaml
│   │   ├── SOUL.md
│   │   ├── agents/reviewer.md
│   │   └── skills/release-notes/SKILL.md
│   └── auditor/
│       ├── profile.yaml
│       └── SOUL.md
└── skills/
    ├── java/
    │   ├── conventions/SKILL.md
    │   └── migrations/SKILL.md
    └── user-stories/SKILL.md
```

Only `shepod.yaml` has a fixed place, at the root. It says which folders each agent uses, and one folder can serve several agents:

```yaml
version: 1
agents:
  dev-java:
    profile: profiles/dev-java
    skills: [skills/java]
  auditor:
    profile: profiles/auditor
    skills: [skills/java, skills/user-stories]
  demo:
    profile: profiles/dev-java # no other skill
```

- **The names** are those of `SHEPOD_CORE_TOKENS`. The file creates no agent: [add it](installation.md#add-an-agent) first.
- **Every agent must be listed.** One that is not takes no message. Its `profile` is required, `skills` is optional.
- **A skill folder** is one skill, when it holds a `SKILL.md`, or a group: each direct subfolder that holds a `SKILL.md` is then a skill.
- **Skills in the profile's own `skills/` folder** are given without being listed.
- Two different skills with the same name for one agent are an error. So are `java.web` and `java-web`, which Claude Code names in the same way.

### A profile

| File           | Content                                                                  |
| -------------- | ------------------------------------------------------------------------ |
| `profile.yaml` | the settings below; required                                             |
| `SOUL.md`      | who the agent is, added to Claude Code's instructions; 20,000 characters |
| `agents/*.md`  | sub-agents, in Claude Code's format                                      |
| `skills/`      | skills of this profile only                                              |

```yaml
# profiles/auditor/profile.yaml
description: Reviews the Java code
provider: claude
model: claude-opus-5-6
effort: high
maxTurns: 40
permissions: read-only
```

| Setting       | Values                                              | When absent |
| ------------- | --------------------------------------------------- | ----------- |
| `description` | shown on the agent's card, 200 characters           | none        |
| `provider`    | `claude`, the only one for now                      | error       |
| `model`       | the full name of a model, such as `claude-opus-5-6` | error       |
| `effort`      | `low`, `medium`, `high`, `xhigh` or `max`           | error       |
| `maxTurns`    | 1 to 1,000: the model's steps for one message       | no limit    |
| `permissions` | `all`, or `read-only`: no command, no written file  | `all`       |

- **Nothing that runs a turn is implicit:** without `provider`, `model` or `effort`, the agent takes no message. `model` is a full name, never an alias such as `opus`, which would change of model by itself.
- **An unknown setting is an error,** so that a typo never disables a limit.
- **A `read-only` agent** reads files and the web, and nothing else: no command, no written file, no hook, neither by itself nor through a sub-agent or a skill. A skill that runs a script does not work with it.
- **A sub-agent** cannot have `---` in its header, where Claude Code would stop reading its limits. It accepts only `name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `maxTurns` and `skills`.
- **Limits:** 1 MiB and 200 files of profile and skills per agent, and 64 KiB for `shepod.yaml`, a `profile.yaml` or a header. The core downloads the whole last commit: with Docker Compose, it must fit in 200 MB, so keep large files out of this repository. A symbolic link or a submodule in a folder in use is an error.

## Connect it to Shepod

With Docker Compose, add these lines to `.env`:

```bash
SHEPOD_CONFIG_REPOSITORY_URL=https://github.com/me/my-shepod-config.git
SHEPOD_CONFIG_REPOSITORY_TOKEN=<the token>
```

- **The token** is needed only for a private repository. On GitHub, create a fine-grained personal access token limited to this repository, with "Contents: Read-only". It stays in the core, and never reaches an agent.
- **Another branch** than `main` goes in `SHEPOD_CONFIG_REPOSITORY_BRANCH`.
- Any Git host works, over HTTPS only. For a host with its own certificate authority, change the `core` service of `compose.yaml`: mount the certificate, and set `GIT_SSL_CAINFO` to its path in `environment`.

Then run `docker compose up -d`, which recreates the core with these values.

**If you installed Shepod before this guide,** update it first, the core before the agents: from [a clone](installation.md#stop-update-remove), which needs `--build`, or with the [published images](installation.md#run-the-published-images). Once a repository is set, an agent too old to apply a profile takes no message and shows "needs updating".

## Check it in the application

The "Configuration" page shows what the core read: the commit, each agent with its folders, and the errors to fix. Choose an agent to read its settings, its `SOUL.md` and its skills. Nothing is changed there: change it in Git.

The core checks the repository every minute. "Fetch" checks it at once.

| Case                                               | Effect                                                          |
| -------------------------------------------------- | --------------------------------------------------------------- |
| `shepod.yaml` is missing or wrong                  | no agent takes a message                                        |
| an agent's profile or skill is wrong or missing    | this agent only takes no message; the page and its card say why |
| the Git host does not answer, or refuses the token | the last version read stays in use, after a restart too         |
| the repository was never read                      | no agent takes a message until it is                            |
| Claude Code did not load a skill or a sub-agent    | the message fails and names it                                  |

A wrong agent stops rather than running with the default settings: a typo would otherwise give a `read-only` agent every right. A message already being answered keeps its settings and its `SOUL.md`; its skills are updated under it.

At each message, the agent compares what Claude Code says it loaded with what is installed. This costs no token. It does not tell whether Claude will use a skill: that depends on its `description`, which must say when to use it. A skill with `user-invocable: false` is not checked, since Claude Code does not announce it.
