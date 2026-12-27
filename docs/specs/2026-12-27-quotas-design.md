# Quotas of Claude Code and Codex

December 27, 2026 · built the same day, not yet compared with real quotas · asked for and approved by the project owner ([plan](../plans/2026-12-27-quotas.md)). Points marked _(my call)_ are the builder's proposals. It covers the quotas of step 5b of the [V1 design](2026-12-18-v1-scope-design.md).

## Intent

The user sees how much of each subscription is used, and when it resets, to know which agent still has room before giving it work _(my reading)_.

**Today:** nothing is shown. Claude Code gives its quotas during each turn, and Shepod ignores them. Codex can be asked at any time, and is not.

**Out of scope:** tokens and cost of a conversation, the "Providers" page, the weekly limits of a single model, a pause or a resumption when a quota is used up, a notification.

**What would make it a failure:** a wrong figure that looks right, such as an old one shown as current, a 0% that means "unknown", or two subscriptions mixed without the owner's doing; a turn that fails or waits because of a quota reading.

## What the user sees

A "Quotas" block at the bottom of the sidebar, as in the design of the application:

```
QUOTAS
Claude · 5 h             42%
████████░░░░░░░░░░░░
resets in 2 h 14
Claude · week            18%
███░░░░░░░░░░░░░░░░░
resets Monday · seen 3 h ago
Codex · 5 h               7%
```

- One gauge for each time window that the provider gives, named after its length.
- **With several subscriptions of one provider,** each has its own gauges, and the names of its agents stand below them. With only one, no agent is named.
- **From 80%,** the bar turns amber _(my call)_.
- **The age of a reading** appears once it is older than 15 minutes _(my call)_.
- **Once its reset time has passed,** or its whole length when that time is not known, a window loses its percentage, and says that it was reset since the last reading.
- **After 7 days,** a reading is not shown any more _(my call)_.
- **Without any reading,** an account has no gauge; without any gauge, the block is not there.

## Which agents share a gauge

Nothing is to be set or named (owner's wish). Each agent sends the core a **fingerprint** of its subscription, a SHA-256, and the agents with the same provider and the same fingerprint share their gauges.

| Provider    | Fingerprint of                                      | Agents that share a subscription                                         |
| ----------- | --------------------------------------------------- | ------------------------------------------------------------------------ |
| Codex       | the account identifier of the ChatGPT login         | always recognized, although each has its own login                       |
| Claude Code | the token, since nothing reliable names its account | recognized when they have the same token; otherwise, gauges of their own |

- **A doubt separates, and never mixes:** two Claude tokens of one subscription give the same quota twice, under the names of their agents. Each figure is right.
- **The fingerprint tells nothing:** the token and the identifier are long random values, which cannot be found again from it. It is computed with a prefix of its own, so that it matches no other digest. It is not shown, logged or given to the front end.
- **After a new Claude token,** the former gauges of the agent stay, with their age, until its next turn: only a reading tells the core the new fingerprint.

## Approaches

| How gauges are grouped                            | For                                               | Against                                                                        |
| ------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------ |
| **By fingerprint** (owner's idea, chosen)         | nothing to set; two subscriptions are never mixed | two Claude tokens of one subscription show the same quota twice                |
| By account, named by the owner (`SHEPOD_ACCOUNT`) | exact, whatever the tokens                        | a name to choose; once forgotten, it mixes two subscriptions without a warning |
| By agent                                          | nothing to set, never mixed                       | the same quota repeated for each agent, with figures as old as its last turn   |

## How it works

### Agent

- **A quota is not an event of a turn:** it belongs to the account, not to the conversation. The driver gives it apart, and the connection sends it in a message of its own.
- **One form for both providers,** made by the drivers: a list of windows, each with its length in minutes, the percentage used from 0 to 100, and the reset time when it is known.
- A reading that cannot be understood is ignored and logged once, without its content. It never fails a turn, and never makes the agent not ready.
- A reading that finds no open connection is dropped. Claude's next one comes with the next turn; Codex is asked again a minute later.

**Claude Code:** the driver reads the `rate_limit_event` messages, including those that come after the final event of the turn.

- Their field `unifiedWindows` holds both windows (5 hours and 7 days). The recordings of the tests have it, but the types of the SDK do not declare it.
- When it is missing, the driver uses the declared fields, which describe one window only.
- The SDK also has a method that reads the quotas on demand. It is not used: it is marked as experimental, and its documentation says that it gives nothing to a token without the profile scope, probably the case of `claude setup-token`. This was not tried.

**Codex:** `CodexSession` asks `account/rateLimits/read`, under the same conditions as for the models: a confirmed account, and the login of the disk.

- It asks once the account is confirmed, then every 5 minutes _(my call)_, and after an `account/rateLimits/updated`, at most once a minute. This notification is partial, so it only says that a new reading is worth it.
- It keeps the general quota of Codex, not those of single models. A window is named after its length, never after its place in the answer.
- A failure keeps the last reading and tries again later. It has no say in whether a turn may start.
- The identifier of the account in the answer is not read: the fingerprint comes from the login, whose digest the session already makes to recognize a workspace. Without an identifier in the login, the agent sends no quota.

### Contract

Version 11: a message `quota_update`, with the fingerprint and the windows. The fingerprint goes with the reading, and not in the `hello`, because the login of Codex may change while the agent is connected. An agent of version 10 stays accepted, and gives no quota.

### Core

- **It dates each reading when it receives it,** so that the clocks of the agents do not matter.
- **It keeps the last reading of each window for each agent,** with the provider and the fingerprint, in a new table of Postgres. A restart loses nothing.
- **A gauge shows the most recent reading** of its window among the agents of its provider and fingerprint.
- It leaves out the readings of an agent that has no token any more, and drops those of an agent that comes back with another provider, or sends another fingerprint.
- A failure of the database is logged, and touches neither the connection nor the turns.
- `GET /api/quotas` gives the gauges, already grouped. It is a route of its own: the list of agents is a strict object, which a page opened before the update would refuse whole with a new field.

### Front end

It reads the quotas with the agents and the conversations, every 10 seconds while the page is visible. Without an answer, the last ones stay, with their age. The logic (names, ages, reset, amber) lives in `src/lib/`.

## Limits

- **Claude's figure is as old as the last turn** of an agent of that account. What is used elsewhere, on claude.ai for example, shows at the next turn.
- **An update of the Claude SDK may drop `unifiedWindows`:** one gauge at most would then be updated at each turn, and the other would grow old, with its age shown.
- **A model may be blocked by its own weekly limit** while both gauges look fine.
- **Two people in one ChatGPT workspace** may have the same account identifier with quotas of their own: their agents would share a gauge. One person with several agents, the case today, is not concerned.

## Units, checked on December 27, 2026

The recordings do not prove them, since their quotas were replaced by made-up values. The real Claude Code was run against a fake API instead, without a token nor quota:

- **Claude Code** passes on the headers of the API as `unifiedWindows`. Its own description says: a fraction of the window, from 0 to 1, sometimes above, and a reset time in Unix seconds.
- **Codex** gives a percentage. The unit of its reset time is not documented: `check:codex` proves with the real Codex that it is Unix seconds, and a time that makes no sense is left out.

No turn on the owner's quota is needed. Once deployed, the owner compares the gauges with `/usage` and `/status`.

## Checks

- Unit tests first, as for every change, with recorded or made-up messages.
- `check:codex`: its fake ChatGPT serves the quotas, and the real Codex must give them back.
- `check:questions`: its fake API sends the rate limit headers, and the real Claude Code must give both windows, so that the CI sees an update that drops them.
- `docs/interface.md` and `docs/api.md` change with the code. No variable is added.
