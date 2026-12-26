# The "Configuration" page in two tabs

December 22, 2026 · short design · approved by the project owner in the conversation. Points marked _(my call)_ are the builder's proposals. It replaces the page described in "What the user sees" of the [profiles design](2026-12-22-profiles-design.md).

> **Changed on December 26, 2026,** at the owner's request: "Connected agents" no longer shows the agents that only the repository lists. "Repository" says of each of its agents whether it is in use here. Two Shepods may share one repository, and an agent of the other one is not something to check.

## Intent

The page mixes what the Git repository declares with the agents that Shepod knows: an agent missing from `shepod.yaml` appears among the declared ones, as an error. The owner wants to see the repository's agents and skills alone, and the connected agents in a tab of their own.

## Goals

1. The "Repository" tab lists the agents of `shepod.yaml` and the skills of the repository, and nothing else.
2. The "Connected agents" tab lists the agents that the core knows, with their state and whether the repository lists them.
3. A skill that no agent uses is visible, marked "unused" _(my call)_.

## Non-goals

- Changing anything in the repository from the page: it stays read-only.
- Changing which agents may take a message, or what an agent receives.
- Listing the profiles that no agent uses.

## Approaches

| Approach                                      | Trade-offs                                                                             | Decision                    |
| --------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------- |
| A. Two lists, agents then skills              | Readable with many skills. Comparing the agents skill by skill is less direct          | **Chosen** (owner's choice) |
| B. A list on the left, the detail beside it   | Best to read long documents. A third column next to the sidebar, to rethink on a phone | Not chosen                  |
| C. The current table, without unlisted agents | Smallest change. One column per skill, soon too wide, and no list of skills            | Not chosen                  |

## What the user sees

### Repository, the default tab

```
Configuration
[ Repository ]  [ Connected agents ⚠ 1 ]

github.com/me/agents-config · main @ fddfa3d · checked 33 s ago              [Fetch]

Agents (3)
  agent-product-owner   profiles/agent-product-owner   in use   [user-stories]
  agent-sre             profiles/agent-sre             in use   no skills
  old-agent             profiles/old-agent             unused, no agent of this name here

Skills (2)
  user-stories   Writes user stories…       used by agent-product-owner
  java           Follows the team's rules…  unused
```

- **An agent opens in place,** under its row: the current detail (settings, `SOUL.md`, sub-agents, skills). One row is open at a time _(my call)_.
- **A skill opens in place** too: its folder, its full description and its `SKILL.md`.
- **An agent whose entry is wrong** stays in the list with its error, and does not open.
- **A skill that cannot be read** stays in the list with its error. When no agent uses it, it blocks nobody.

### Connected agents

```
Agent                 State             Repository
agent-product-owner   online · v0.1.0   listed
agent-sre             offline           listed
agent-3               online · v0.1.0   ⚠ `shepod.yaml` does not list this agent.
```

- **Every agent the core knows is listed,** offline ones included: an agent that should be connected and is not is what one looks for here _(my call)_.
- **The number on the tab** counts the lines with ⚠: the agents that the repository keeps from working. An offline agent is not counted _(my call)_.
- **Without a repository,** this tab shows the states only. "Repository" keeps its current explanation of how to set one.

### When the repository gives nothing usable

`shepod.yaml` is missing or wrong as a whole, or nothing was ever read:

- "Repository" shows that error in place of both lists, never "There is no agent yet".
- "Connected agents" shows it once above the table, not on each line, and the number is 1.

## How it is built

- **Addresses** _(my call)_: `/configuration` and `/configuration/agents`, so that a tab can be reloaded and shared. The tabs are links in a `nav`, with `aria-current`. The header's "Configuration" link stays marked as current on both.
- **Skills of the repository:** `readConfiguration` also gives the list of the skills: those the agents use, a profile's own included, and every folder with a `SKILL.md` under `skills/` at the root. Each has its folder, name, description, document or error, and the agents that use it. An agent whose entry is wrong still counts as a user of the folders it lists.
- **Bounds:** at most 200 skills listed and 1 MiB of unused `SKILL.md` files. Past either, the page says that the list is cut; the agents are not affected.
- **Errors of the unused skills** are caught one skill at a time: none may reach the error of the whole version, which would stop every agent.
- **Front API:** `GET /api/configuration` gains `skills`, without the documents; a new route gives one skill with its `SKILL.md`. A skill is known by its **folder**, given as a query parameter, since two folders may hold skills of the same name. `agents` holds only those of `shepod.yaml`.
- **Connected agents** come from `GET /api/agents`, already read every 10 seconds.
- **Stored version:** the list of skills is optional when read back, so a version stored before this change stays usable until the first check.
- **Nothing changes** in the core ↔ agent contract, so the agents need no update.

## Tests

- `readConfiguration`: a used skill, an unused one, a group of skills, a profile's own skill, an unreadable unused skill that leaves every agent usable, both bounds.
- `ConfigurationService.view`: an agent missing from `shepod.yaml` is no longer in `agents`; `resolve` still refuses it.
- A version that is unusable or was never read, in both tabs.
- The new route: a skill, two skills of the same name, an unknown one, a visitor not signed in.
- A version stored without skills is still read.
- Front end: the lines of "Connected agents" and the number on the tab, for each case above, with and without a repository.

## Documentation

The screens are drawn in the [application's design](https://claude.ai/code/artifact/a580fa55-fdf7-4548-badc-bd18dee0a6a5) before they are built, once this document is approved.

`docs/profiles.md` and the "What the user sees" section of the profiles design follow in the same pull request.
