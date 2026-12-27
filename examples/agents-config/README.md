# My Shepod agents

Who my agents are, and what they know how to do. [Shepod](https://github.com/jbwittner/shepod) reads this repository and gives each agent its part.

| Agent        | Role                                |
| ------------ | ----------------------------------- |
| `demo`       | writes code, tests it, commits it   |
| `researcher` | compares options, cites its sources |
| `codex`      | writes code, with Codex             |

Each one can do everything in its own container: its secrets and its network limit it, not its profile.

## Layout

```
├── shepod.yaml                 # which agent uses which folders
├── profiles/
│   ├── developer/
│   │   ├── profile.yaml        # effort, limit of steps
│   │   ├── SOUL.md             # who the agent is
│   │   ├── agents/             # its sub-agents
│   │   └── skills/             # skills of this profile only
│   ├── researcher/
│   └── codex-developer/        # a Codex agent, with a sub-agent of its own
└── skills/                     # skills that profiles share
    ├── engineering/
    └── writing/
```

## Change something

| I want to…               | Do this                                         |
| ------------------------ | ----------------------------------------------- |
| change an agent's role   | edit its `SOUL.md`                              |
| teach a skill            | add `skills/<group>/<name>/SKILL.md`            |
| give a skill to an agent | list its folder, or its group, in `shepod.yaml` |
| add an agent             | add it to Shepod first, then to `shepod.yaml`   |

Merge to `main`: it applies from the next message, without a restart. The "Configuration" page of Shepod shows any error.

**An agent's model is not in this repository:** set its `SHEPOD_MODEL` variable, where Shepod is installed, then recreate its container. This ends its messages in progress.

## Two rules

- **No secret here:** everything is sent to the model.
- **Protect `main`:** whoever can push to it controls the agents.
