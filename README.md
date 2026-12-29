# Shepod

**Your coding agents, on your own machines, in one web screen.**

Shepod runs each agent in its own container, with its own role and its own secrets. You talk to all of them from your browser, and they keep working when you close the tab.

_Shepod_ = _shepherd_ + _pod_: the shepherd of pods.

![A conversation: the tools the agent used, then its answer with code](docs/images/interface/conversation.png)

## Why

A coding agent on your laptop is great, until you want several of them, all the time.

| Without Shepod                                                       | With Shepod                                                          |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| You approve commands all day, or let the agent loose on your machine | It runs freely, **inside its own container**                         |
| You close the laptop, the work stops                                 | It runs on **your server**; come back later, the answer is there     |
| One terminal per agent                                               | **One screen** for every agent and conversation                      |
| Every agent sees the same tokens                                     | **Each agent only holds its own secrets**                            |
| Prompts and skills copied from machine to machine                    | Roles and skills **versioned in Git**, applied from the next message |

> [!CAUTION]
> **Shepod limits a leak, it does not prevent one.** An agent that is compromised, by a malicious repository for example, can have everything in its container stolen: its Claude token or ChatGPT login, its other secrets, its files and its conversations. The container keeps the damage to that one agent. Read [what an agent can do](docs/installation.md#what-an-agent-can-do) before you give it a repository or a secret.

It uses your own Claude or ChatGPT subscription, and your conversations are stored in your own Postgres.

## How it works

```mermaid
flowchart LR
    you["Your browser"] --> core
    git[("Your Git repository<br/>roles and skills")] --> core
    subgraph home["Your server"]
        core["<b>Core</b><br/>web screen, conversations"] --- db[("Postgres")]
        core <--> a1["<b>developer</b><br/>container"]
        core <--> a2["<b>researcher</b><br/>container"]
    end
    a1 --> claude["Claude or ChatGPT"]
    a2 --> claude
```

- The **core** serves the web screen and keeps the conversations. It never holds a Claude token nor a ChatGPT login.
- An **agent** is a container that runs Claude Code or Codex, with its own default model. It connects to the core by itself.
- A **Git repository** says who each agent is. It is optional.

![Starting a conversation: choose an agent, describe the task](docs/images/interface/new-conversation.png)

See [every screen](docs/interface.md), on a phone too.

## Try it

You need Docker, a Claude subscription, and Claude Code to create a token. Nothing to build: the images are published.

1. Choose the latest `main-<date>-<sha>` tag on the [package page](https://github.com/jbwittner/shepod/pkgs/container/shepod-core), and download the two files that go with it:

   ```bash
   mkdir shepod && cd shepod
   tag=main-20261222135843-2497ba3     # replace with your tag
   base="https://raw.githubusercontent.com/jbwittner/shepod/${tag##*-}/deploy/compose"
   curl -fsSLO "$base/compose.yaml"
   curl -fsSLO "$base/init-secrets.sh"
   ```

2. Write the version and the secrets into `.env`:

   ```bash
   echo "SHEPOD_VERSION=$tag" >> .env
   sh init-secrets.sh demo
   claude setup-token
   ```

3. Add the token it prints to `.env`, as `SHEPOD_CLAUDE_OAUTH_TOKEN=<the token>`, then start:

   ```bash
   docker compose up -d
   ```

Open <http://127.0.0.1:8080>, sign in with the `SHEPOD_FRONT_TOKEN` of `.env`, and say hello to `demo`.

To build the images yourself, see [Build the images locally](docs/installation.md#build-the-images-locally).

## Give an agent a role

Two short files in a Git repository turn an agent into a specialist:

```yaml
# profiles/researcher/profile.yaml
description: Compares options and cites its sources
effort: medium
maxTurns: 60
```

```markdown
<!-- profiles/researcher/SOUL.md -->

You research technical questions and help the user decide.

- Start with the answer, then the reasons.
- Say what you could not verify. Never fill a gap with a guess.
```

Copy [the example repository](examples/agents-config/) to start: three agents, two sub-agents and four skills.

The "Configuration" page shows what each agent receives:

![Configuration page: the agents of the repository, with their profile and skills](docs/images/interface/configuration.png)

## Where it stands

Shepod is young, and has no released version yet. One installation serves one person.

| Works today                                                                               | Planned                                     |
| ----------------------------------------------------------------------------------------- | ------------------------------------------- |
| Conversations with Claude or Codex, streamed, in parallel                                 | Projects, whose tasks go to the right agent |
| [Codex agents](docs/installation.md#a-codex-agent), with your ChatGPT account             | GitHub App                                  |
| Roles, skills, sub-agents and limits from Git                                             | Kubernetes manifests                        |
| [Changes of an agent](docs/interface.md#the-changes-of-an-agent), shown in the web screen |                                             |
| [The work of each sub-agent](docs/interface.md#follow-the-work), live                     |                                             |
| [Branches and pull requests](docs/installation.md#give-it-github), with `git` and `gh`    |                                             |
| Docker Compose; your own image based on the agent                                         |                                             |
| [Quotas of your subscriptions](docs/interface.md#start-a-conversation), in the sidebar    |                                             |

## Documentation

| I want to…                       | Read                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| install, update or add an agent  | [Installation](docs/installation.md)                                                 |
| see what it looks like           | [The interface](docs/interface.md)                                                   |
| give my agents a role and skills | [Profiles and skills](docs/profiles.md)                                              |
| look up a variable               | [Configuration](docs/configuration.md)                                               |
| fix a problem                    | [Troubleshooting](docs/tips.md)                                                      |
| call the API                     | [HTTP API](docs/api.md)                                                              |
| understand the code              | [Architecture](docs/architecture.md)                                                 |
| contribute                       | [Development](docs/development.md)                                                   |
| know why it is built this way    | [Designs](docs/specs/), starting with [V1](docs/specs/2026-12-18-v1-scope-design.md) |

Coding agents that work on this repository follow [AGENTS.md](AGENTS.md).

## Security

Report a vulnerability privately, as the [security policy](SECURITY.md) explains, never in a public issue.

## License

Copyright 2026 Jean-Baptiste Wittner. Shepod is under the [Apache License 2.0](LICENSE).
