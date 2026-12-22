# Shepod

A self-hosted harness for coding agents: fixed Claude and Codex agents, each in its own environment with its own secrets, driven from a single web screen. Deployed on Kubernetes or with Docker Compose; an agent can also run in your own image or on a VM. In V1, one installation serves one person.

_Shepod_: from _shepherd_ and _pod_, the shepherd of pods.

![A conversation with an agent: the tools it used, then its answer with code](docs/images/interface/conversation.png)

![Starting a conversation: choose an agent and describe the task](docs/images/interface/new-conversation.png)

More screens, on a phone and in the light theme too: [the interface](docs/interface.md).

## Architecture

![V1 architecture](docs/images/v1-architecture.png)

## Quick start

With Docker, from a clone of this repository:

```bash
cd deploy/compose
./init-secrets.sh demo
docker compose up -d --build
```

Then open <http://127.0.0.1:8080>. The [installation guide](docs/installation.md) explains each step, and how to [run the published images](docs/installation.md#run-the-published-images) with only the example `compose.yaml`, without a clone.

## Documentation

| Guide                                             | Read it to                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------- |
| [Installation](docs/installation.md)              | run Shepod with Docker Compose, add an agent, extend the agent image   |
| [The interface](docs/interface.md)                | see each screen, and what can be configured from it                    |
| [Configuration](docs/configuration.md)            | set the environment variables and secrets, and know the endpoints      |
| [Getting started to develop](docs/development.md) | set up your machine, run the modules from sources, open a pull request |
| [Architecture](docs/architecture.md)              | understand the modules, their boundaries, the lint and the versions    |
| [Tips](docs/tips.md)                              | find a shortcut or a fix for a common problem                          |

Design documents:

- [V1 design](docs/specs/2026-12-18-v1-scope-design.md): intent, stack, design and milestone order.
- [Projects](docs/specs/2026-12-22-projects-design.md), not built yet: describe a project and give its tasks to specialized agents.
- [Release workflow, deferred design](docs/specs/2026-12-20-release-workflow-design.md): how versions will be released when needed.
- [Milestone 1 plan: `codex app-server` prototype](docs/plans/2026-12-18-shepod-milestone1-codex-app-server-prototype.md).
- [CI plan](docs/plans/2026-12-20-ci.md).
- [Migration of the core and the agent to NestJS and TypeORM](docs/specs/2026-12-21-nestjs-migration-design.md), and its [plan](docs/plans/2026-12-21-nestjs-migration.md).

Coding agents working on this repository follow [AGENTS.md](AGENTS.md).
