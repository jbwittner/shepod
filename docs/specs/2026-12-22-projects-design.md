# Projects

December 22, 2026 · design · scope and approach approved by the project owner in the conversation. Points marked _(my call)_ are the builder's proposals. Not built yet: it comes after GitHub access (milestone 4 of the [V1 design](2026-12-18-v1-scope-design.md)), and amends that design where the last section says so.

## Intent

Organize the work by project rather than by agent. A "Projects" tab describes each project once: what it is, its repositories, its instructions. From a project, the user gives a task to the right specialist: a Java developer agent for a feature, a product owner agent to refine user stories, an SRE agent to look at the production pods.

The idea comes from a desktop application, Kairos, which groups agents under tasks and starts a task from a prompt and a chosen agent.

## Goals

1. Create, edit and delete a project: name, description, repositories, instructions, suggested agents.
2. Start a task from a project: choose an agent, write the prompt, and follow the answer as in any conversation.
3. Give the agent the project's description and instructions with each task, without the user repeating them.
4. See the tasks of a project with their agent and state: in progress, waiting for you, done.
5. Keep conversations without a project.

## Non-goals

- Creating an agent or a container on demand.
- Priorities, a backlog, an orchestrator, sub-tasks, and choosing the agent automatically.
- Delegation between agents, already postponed by the V1 design.
- Synchronization with an issue tracker (GitHub Issues, Jira).
- CPU, memory and swap of the agents: a separate feature, to design later (user's decision).

## Anti-goals

- A project that seems to grant access: an agent's rights come only from its own secrets and network, never from a project.
- A secret written in a project's description or instructions: they are stored in Postgres and sent to the model.
- Deleting a project that silently deletes conversations or unpushed work.

## Approaches

| Approach                                          | Trade-offs                                                                                                                                                                                  | Decision                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| A task goes to an agent that is already deployed  | Keeps V1's fixed, isolated agents, each with its own secrets. Each specialist must be deployed once                                                                                         | **Chosen** (user's decision) |
| Shepod creates a container on demand for the task | Closer to Kairos, no agent to prepare. The core would have to drive Docker or Kubernetes and hand out the agents' secrets, which V1 avoids: a compromised core would then reach all of them | Not chosen                   |

## Design

### What the user sees

```
Projects > Shop                                    [Edit]
Sales API, Java 25 · repositories: shop-api, shop-front
[+ New task]

 ● Add payment in 3 instalments   dev-java   in progress
 ● Pods that restart              sre        waiting for you
 ○ Refine the cart stories        po         done
```

- **Navigation:** a "Projects" entry in the main navigation. The list shows each project with its description and its number of open tasks.
- **New task:** the "Nouvelle" screen of the design, opened from the project: a card per agent, the suggested ones first, a repository, an optional title and the prompt. An agent that is offline or not ready cannot be chosen, and its card says why, as today.
- **The task itself** is the conversation screen, with a link back to its project.
- **Outside the tab,** a conversation that belongs to a project also stays in the sidebar, under its agent _(my call)_.
- The design canvas has no "Projects" screen yet: the list, the project page and the edit form must be drawn there before they are built. The existing "Dépôts" screen is about something else, the repositories each agent may touch.

### A project

| Field            | Content                                                                   | Bound _(my call)_ |
| ---------------- | ------------------------------------------------------------------------- | ----------------- |
| Name             | required, unique                                                          | 80 characters     |
| Description      | what the project does                                                     | 2,000 characters  |
| Repositories     | `owner/name` on github.com; none is allowed                               | 20                |
| Instructions     | what every agent must know: conventions, environments, vocabulary         | 10,000 characters |
| Suggested agents | names of agents; a suggestion only, any other agent can still take a task | 20                |

- **Projects live in Postgres** and are edited in the front end, unlike profiles, which are files _(my call)_: a project changes often, and concerns several agents.
- **A suggested agent the core no longer knows** stays in the project, shown as "unknown agent", and cannot be chosen _(my call)_.

### Specialists

A specialist is an ordinary agent: its **profile** (`SOUL.md`, skills, model) gives it its role, and its image gives it its tools. Nothing new is needed in the core. Examples:

| Agent      | Profile                                | Image and access                               |
| ---------- | -------------------------------------- | ---------------------------------------------- |
| `dev-java` | Java conventions and skills            | image extended with a JDK; GitHub write access |
| `po`       | how to write and split user stories    | base image; read access to the repositories    |
| `sre`      | how to diagnose, never change anything | image with `kubectl`; see "The SRE agent"      |

### A task

A task is a **conversation attached to a project**, not a new object: streaming, stopping, the queue and the history work without change.

- **Title:** the one the user typed, otherwise the first line of the prompt, as for any conversation.
- **Repository:** one of the project's repositories, or none, for example for a product owner or SRE task. The worktree is created from it. An agent that needs another repository of the project clones it into the conversation's folder, as the V1 design already asks _(my call)_.
- **State** _(my call: the end of a turn does not mean that the task is finished, so only the user closes a task)_:

  | State           | When                                                                         |
  | --------------- | ---------------------------------------------------------------------------- |
  | In progress     | a turn runs or waits for its turn                                            |
  | Waiting for you | the agent asks a question, or its turn ended; a failed turn is shown as such |
  | Done            | the user marked the task as done; sending a new message reopens it           |

- **Moving:** a conversation cannot be moved to another project in this version _(my call)_.

### What the agent receives

- The core sends the project's name, description, instructions and list of repositories **with each turn**. A change applies from the next turn, as for profiles _(my call)_.
- They are added to the agent's instructions, after the profile: `SOUL.md` says who the agent is, the project says what it works on. The repository's `CLAUDE.md` or `AGENTS.md` still applies.
- **Contract:** `turn_start` gains an optional project, which requires a new version of the agent protocol. An agent of the previous version still runs conversations without a project, but the core gives it no task of a project: it shows as "needs updating" there.

### Front API

Routes to list, create, read, edit and delete projects under `/api/projects`. `POST /api/conversations` accepts an optional project, repository and title, and a route marks a conversation as done or reopens it. Every operation receives the actor and goes through `can(actor, action, resource)`, as the V1 design requires for V2.

### Deleting a project

The confirmation gives the number of tasks. Deleting the project **detaches its tasks**: they become conversations without a project, with their history and their worktree, and their next turns no longer receive the project's instructions _(my call)_. Deleting a conversation stays a separate action, with its own check of what would be lost.

### The SRE agent

By default, V1 prevents an agent from reaching the cluster: the NetworkPolicies block private ranges, and `automountServiceAccountToken` is `false`. Those defaults do not change. An agent that examines production pods is an exception that the person who deploys it makes **for that agent only**, and that the installation guide will describe:

- a dedicated ServiceAccount, with its token mounted in this agent only;
- a read-only role, limited to the namespaces to examine: pods, their logs, events and deployments. No access to Secrets, no `exec`, no `port-forward`;
- a network rule that opens the Kubernetes API server, and nothing else, to this agent;
- a warning: logs can contain personal data or secrets, and what the agent reads is sent to the model provider.

The role is what guarantees read-only access, not the agent's instructions.

## Tests

As for conversations: the rules are tested against an in-memory store, the TypeORM store and its migration against a real Postgres. A real run checks a task with a repository, a task without one, a change of the instructions between two turns, and the deletion of a project that has tasks.

## What this amends in the V1 design

- Projects become a goal of V1, built after GitHub access as milestone 4b.
- A conversation may belong to a project, and has a "done" mark.
- An agent may be given read-only access to a Kubernetes cluster, as a documented exception.

## Left to the builder

The visual details once the screens are drawn, the exact routes and error codes, the names of the tables and columns, and the wording that introduces the project in the agent's instructions.
