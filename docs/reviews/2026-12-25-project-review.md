# Project, architecture and code review

December 25, 2026 · review · asked for by the project owner, at commit `81f48ab`. Five reviewers read the project in parallel: the project as a whole, the architecture, and the code of `core`, of `agent`, and of `front` with `common`. Every file of the four `src/` folders was read in full. `pnpm check` passed on that commit.

This document is written to be given to a coding agent, which corrects the findings one by one.

## How to use this report

- **Read `AGENTS.md` first.** Its rules apply to every correction: a failing test before the code, one test file per method, a single `return`, English everywhere, and a pull request for every change.
- **One finding is one change.** Each has an identifier, the place in the code, the problem, the correction, and what proves it is done. Group them by pull request as the [suggested order](#suggested-order) says, and keep each pull request small enough to be read.
- **Line numbers are those of commit `81f48ab`.** Read the code again before changing it: a line may have moved.
- **A finding may be wrong.** Try to reproduce it with a failing test first. When the test cannot fail, the finding is refuted: say so in the pull request, and correct nothing.
- **The [decisions](#decisions-for-the-owner) belong to the owner.** Never settle one alone. A finding that names a decision waits for it.
- **Tick the finding off here** in the pull request that corrects it, by adding `**Done:** #<pull request>` under it.

Each finding has a status:

| Status     | Meaning                                                                             |
| ---------- | ----------------------------------------------------------------------------------- |
| confirmed  | Found by a reviewer, then read again in the code by the lead reviewer.              |
| reported   | Found by one reviewer, with the lines as evidence; not read a second time.          |
| to confirm | The mechanism is in the code, but its effect was not tried: try it before the work. |

And a severity: **major** (a user loses work, or a security boundary does not hold), **medium** (a real weakness with a narrow trigger), **minor** (wrong, but with little effect today).

## What is good, and must stay

- **Conversations stay consistent.** One promise chain per conversation, a Postgres advisory lock for each write, a partial unique index that allows one running turn, and `StoreUnavailableError.mayBeStored`, which tells "certainly not written" from "maybe committed" (`packages/core/src/conversations/conversations.service.ts`, `packages/core/src/database/typeorm-conversation-store.ts`).
- **The single final event holds**, in the database and in the agent's `TurnRunner`: no path giving zero or two was found.
- **The layers are clean.** The domain defines `TurnGateway` and `ConversationStore`; `agents/` and `database/` implement them. Controllers only parse with zod and map errors. Migrations only, `synchronize: false`.
- **The Git reader is hardened** (`packages/core/src/configuration/git-repository.ts:213-254`): `--` before the URL, `protocol.allow=never`, no redirect, the token as a header in the environment.
- **Secrets stay out of the logs**, and tests assert it. Profile paths are checked on both sides and links are never followed. Codex's TOML is built from constants only.
- **The front end validates every answer with zod**, renders the agents' Markdown without HTML, and holds the races between conversations.
- **The tests assert behaviour:** 1,787 tests, a real Postgres behind a proxy that can hold a `COMMIT`, real WebSockets on port 0, fake timers.
- **The coding rules are really applied:** of 735 named functions, none has more than one `return`, and none lacks its comment.
- **The documentation matches the code:** about twenty claims were checked, and almost all are exact. The known limits are written down honestly.
- **The CI has the least privileges:** actions pinned by SHA, `persist-credentials: false`, a dry run for the pull requests.

## Decisions for the owner

### DEC-1 — Should a turn survive a disconnection or a restart?

**Decided on December 26, 2026: implement it.** See the [design](../specs/2026-12-26-turns-resume-design.md). What follows describes the code before it. ROB-12 can now be corrected.

The V1 design lists "a core redeployment that loses turns in progress" as an anti-goal (`docs/specs/2026-12-18-v1-scope-design.md:105`), and plans sequence numbers, acknowledgements and resending (milestone 2b). None of them exists: a WebSocket that closes fails the running turn and every queued one (`packages/core/src/agents/agent-socket.ts:173-181`, `packages/core/src/conversations/conversations.service.ts:566-580`), and a start of the core fails every unfinished turn (`packages/core/src/database/database-connector.ts:74`). `docs/architecture.md` describes this honestly.

Choose one:

- **implement it:** a sequence number per turn and a buffer on the agent, a `hello` that lists the live turns, a time of grace before `lose` when the same `instanceId` connects again, and a delayed `failUnfinished` at the start of the core;
- **or amend the design**, and say that a turn is lost by a disconnection in V1.

Waiting for it: ROB-12.

### DEC-2 — How does a contract change without updating everything at once?

- Core ↔ agent: `PROTOCOL_VERSION` and `TURNS_PROTOCOL_VERSION` are both 5 (`packages/common/src/agent-protocol/version.ts:2,8`), and the messages are strict objects. An agent of the previous version therefore refuses any new field: it connects only to be told that it needs an update.
- Core ↔ front: the contract has no version, and the front end parses strictly. A tab left open during an update of the core breaks on a new kind of event.
- Stored events have no version either (`packages/core/src/database/entities.ts:92-93`): a renamed field would make every old conversation unreadable.

Choose what "the previous version is accepted" must mean, and whether the readers ignore what they do not know. Waiting for it: COM-1, FRT-2, ROB-13.

### DEC-3 — Does a Claude turn with full access trust the settings of its working folder?

`settingSources: ["project"]` (`packages/agent/src/drivers/claude-profile.ts:46`) loads `.claude/settings.json` from the folder of the session. Its hooks, its `apiKeyHelper` and its `env` (`ANTHROPIC_BASE_URL`, for example) may come from a cloned repository or from an earlier turn, and could send the token elsewhere. Codex marks the same folder `untrusted` (`packages/agent/src/drivers/codex.ts:216`). **Status: confirmed** after the review, with the real Claude Code, a made-up token and local servers. The `env` of the folder's `.claude/settings.json` sent the token and the user's words to another address, directly or through a proxy without the TLS check. `apiKeyHelper` ran its command with the token in its environment, and a `SessionStart` hook ran its command. This holds for a `.claude/` at the root of the conversation's folder. In a repository cloned into a subfolder, neither its settings, its hooks nor its skill were loaded, even after `cd` and in a second turn.

**Decided by the owner: keep and document the gap.** Loading no setting of the folder would also lose the skills, sub-agents, commands and hooks found there, and Shepod means to limit a leak to one container, not to prevent it. The limit is written in red in the README, the security policy, and the installation and profile guides.

**With the worktrees,** a repository becomes the working folder. The owner confirmed the rule of the [provider design](../specs/2026-12-22-agent-provider-design.md#the-trusted-repositories): only a repository listed in `trustedRepositories` loads its settings, skills, sub-agents and the rest.

### DEC-4 — Do the coding rules change?

The reviewers' opinion, with examples from the code:

- **The single `return` costs much in a complex flow.** `packages/agent/src/drivers/claude.ts:46-152` is 107 lines with six levels of nesting and five mutable flags; `packages/front/src/lib/session.ts:47` starts its result at `wrongToken`, so a forgotten branch returns it silently. Proposal: allow guard clauses at the top of a function, or forbid a default value on the result variable so that TypeScript proves that every path assigns it.
- **One test file per method fragments the tests.** 40 test files have 15 lines or fewer, and the shared code swelled into `packages/agent/test/helpers.ts` (1,771 lines) and `packages/core/test/helpers.ts` (1,444 lines). Proposal: one file per class or route, one `describe` per method, and helpers split by domain.
- **"No magic value" is applied too far** for values such as `MEDIA_TYPE_SEPARATOR = ";"`, which push about sixty lines of constants ahead of the logic in `packages/core/src/core.module.ts`.
- **No rule of the house is checked by a machine.** With no violation today, locking them is cheap (CI-6).

### DEC-5 — Does `AgentDriver` grow, for a third provider?

The interface is `runTurn` and `close` only (`packages/agent/src/turns/agent-driver.ts:43-55`), so the facts of each provider leak around it: `packages/agent/src/main.ts:93-123` branches on the provider, `unsupportedSetting` hard-codes Codex in `common` (`packages/common/src/agent-protocol/provider-support.ts:8-10,22`) and is checked in three places, and the core hard-codes `CLAUDE_CODE_MODELS` (`packages/core/src/agents/registry.ts:162-171`). A third provider would touch about eight files in three modules.

Proposal: put `capabilities`, `models()`, `missing()` and a shutdown budget on the driver, and announce the capabilities in `hello`. Not urgent while there are two providers.

### DEC-6 — Which document is the reference?

`AGENTS.md` names the V1 design "the reference for any decision", but six later designs amend it through notes at its top, and its body still says `SHEPOD_CODEX_AUTH_JSON` (line 379), Compose file secrets (508, against 383), an abstract Unix socket with "lock file rejected" (139, while the code uses `disk-lock.ts`), "Drizzle migration" (140), and shadcn-svelte and xterm (41). An agent that follows it is misled. Proposal: one document of the current decisions, with the replaced paragraphs struck.

## Suggested order

| Pull request | Findings                                   | Why first                                              |
| ------------ | ------------------------------------------ | ------------------------------------------------------ |
| 1            | SEC-1, SEC-2, SEC-6                        | The boundary of port 8080 is the widest opening.       |
| 2            | SEC-3                                      | An XSS would give the agents' shells.                  |
| 3            | ROB-1                                      | An agent that never reconnects needs a manual restart. |
| 4            | ROB-2                                      | A short Postgres failure loses the agents' work.       |
| 5            | CI-1, CI-2                                 | The security rules are proven by hand only.            |
| 6            | SEC-4, ROB-3, ROB-4, ROB-9, ROB-10         | Small and certain corrections of the core.             |
| 7            | FRT-1, FRT-2, FRT-3                        | The front end fails in silence or in a loop.           |
| 8            | ROB-5, ROB-6, ROB-7, ROB-8, AGT-3 to AGT-8 | Hardening of the agent.                                |
| 9            | CI-3, CI-4, CI-5                           | Supply chain.                                          |
| later        | COM, TST, DOC and CLN findings, by module  | No user is hurt today.                                 |

## Security

### SEC-1 — The agents' containers reach the front API

**Done:** #38 (with Docker Desktop, the published port stays reachable)

- **Severity:** major · **Status:** confirmed
- **Where:** `deploy/compose/compose.yaml:104` (the core is on `front`, `agents` and `db`); `packages/core/src/main.ts:62` (`app.listen(config.httpPort)`, on every interface).
- **Problem:** a command run by an agent reaches `core:8080`. The design's own check for Compose (§7) says it must not. The only barrier left is `SHEPOD_FRONT_TOKEN`: the `Origin` check (`packages/core/src/api/session.guard.ts:68-78`) is satisfied by any client that is not a browser.
- **Correction:** this needs a short design first, since an interface of a container has no fixed address. Options: a listening address per port, read from the environment; or a filter on the 8080 listener that refuses a request arriving on the `agents` network. Update `docs/configuration.md`, the `dev.env.example` files and `docs/installation.md` with it.
- **Done when:** a test starts the core with the front API bound apart, and a request to it through the agents' listener is refused; with the Compose deployment running, `docker compose exec agent-demo` cannot open `core:8080`.

### SEC-2 — Nothing slows down the attempts to sign in

**Done:** #38

- **Severity:** major (with SEC-1) · **Status:** confirmed
- **Where:** `packages/core/src/api/session.controller.ts:44-57`.
- **Problem:** `POST` of the session compares the token and answers 401, without a count or a delay. A token of 16 characters is the minimum accepted.
- **Correction:** bound the failed attempts in time, for the whole core rather than by address (one owner, and the address is the proxy's). Answer 429 with `Retry-After`; add the status to `common`.
- **Done when:** a test sees the 429 after the bound, and a correct token accepted again once the time has passed (fake timers).

### SEC-3 — No Content-Security-Policy is sent

**Done:** #38

- **Severity:** major · **Status:** confirmed
- **Where:** `packages/front/src/routes/layout.css:2` says "a strict CSP holds"; no `content-security-policy` exists in the repository; `packages/core/src/core.module.ts:167-173` serves the front end without a header.
- **Problem:** the front end renders Markdown written by agents. The only barrier against an injected script is the properties given to a library (`packages/front/src/lib/components/AgentMarkdown.svelte:31-65`), and a script in that page can post messages to agents that run commands. The built `index.html` has an inline script, so `script-src 'self'` would not even work as built.
- **Correction:** `kit.csp` of SvelteKit in `hash` mode, or a header set by the core with the hash of the inline script; add `X-Content-Type-Options: nosniff`, `Referrer-Policy` and `frame-ancestors 'none'`. Correct the comment of `layout.css`.
- **Done when:** a test of the core reads the headers on `/` and on a file of the front end; a test renders `AgentMarkdown` with hostile Markdown (`<script>`, `javascript:` link, `<img onerror>`, raw HTML) and finds no executable node; the application still loads in a browser.

### SEC-4 — The agents' tokens are checked less than the front token

**Done:** #38

- **Severity:** minor · **Status:** confirmed
- **Where:** `packages/core/src/config/secrets.ts:128-146`; `packages/core/src/agents/registry.ts:82-95,239-245`.
- **Problem:** three weaknesses.
  - Two agents may have the same token: `authenticate` returns the last match, so the first agent is refused for ever with "invalid hello".
  - A token has no minimum length (`demo=x` is valid), while the front token needs 16 characters.
  - `isSameToken` compares the lengths first, so the time reveals the length, although the comment at `registry.ts:80` says "timing reveals nothing". `packages/core/src/api/session.controller.ts:75-80` hashes first.
- **Correction:** refuse a token used twice and a token under the minimum length, in `secrets.ts`; move the hashed comparison to one function used for both tokens.
- **Done when:** tests refuse `a=T,b=T` and a short token, with a message that quotes no value; one comparison function is left.

### SEC-5 — `git ls-remote` runs in the temporary folder

**Done:** #38

- **Severity:** minor · **Status:** reported
- **Where:** `packages/core/src/configuration/git-repository.ts:126`.
- **Problem:** with `cwd = tmpdir()`, a `/tmp/.git/config` written by the same user would be read by Git.
- **Correction:** run it in the folder made by `mkdtemp`, or set `GIT_CEILING_DIRECTORIES`.
- **Done when:** a test plants a `.git/config` in the parent folder and sees that Git ignores it.

### SEC-6 — A comment of the Compose file is wrong

**Done:** #38

- **Severity:** minor · **Status:** reported
- **Where:** `deploy/compose/compose.yaml:78-79` says that the core "calls its /status"; the core has no HTTP client.
- **Correction:** rewrite the comment with what port 8082 is really for.

## Robustness

### ROB-1 — The agent never notices that the core is dead

**Done:** #39

- **Severity:** major · **Status:** confirmed
- **Where:** `packages/agent/src/core-connection/connection.ts:173-221`: no `ping` listener, no timer, no `handshakeTimeout`. Only the core pings (`packages/core/src/agents/agent-socket.ts:95-104`).
- **Problem:** after a power loss of the core's host or a network partition, no close reaches the agent. It stays `connected` in `/status` and never connects again until someone restarts it; a turn in progress keeps using the quota.
- **Correction:** arm a timer at each `ping` of the core, of about two and a half times the core's interval (share the interval through `common`); call `ws.terminate()` when it fires; set `handshakeTimeout` on the `WebSocket`.
- **Done when:** a test with a fake core that stops pinging sees the agent close and connect again (fake timers); a test sees a handshake that never ends given up.

### ROB-2 — One failed write of an event loses the turn and those that wait

**Done:** #38

- **Severity:** major · **Status:** confirmed
- **Where:** `packages/core/src/conversations/conversations.service.ts:606-608`: the `catch` calls `#abandonTurns` for any error. `#storeMessage` (line 384) does read `mayBeStored`. No pool size in `packages/core/src/database/database-options.ts`.
- **Problem:** a restart of Postgres, or two seconds of wait for one of the ten default connections, returns `mayBeStored = false`: nothing was written, and the turn fails with "The database was unavailable".
- **Correction:** when `mayBeStored` is false, try the same write again, a bounded number of times, with the existing bound on the waiting events as back-pressure. Set the pool size explicitly.
- **Done when:** a test with the proxy that silences Postgres for a moment sees the turn go on and its events stored in order, once; a test sees the turn abandoned once the bound is passed.

### ROB-3 — `answer()` may wait for ever

**Done:** #38

- **Severity:** minor · **Status:** reported
- **Where:** `packages/core/src/conversations/conversations.service.ts:272-280` (`await delivery.promise`, without a limit).
- **Problem:** if the agent takes the reply and never sends `question_closed`, the HTTP request stays open, and every new attempt gets 409 until the turn ends.
- **Correction:** a time limit on the delivery, which calls `refuseDelivery`.
- **Done when:** a test with an agent that stays silent sees the request answered after the limit, and a second reply accepted.

### ROB-4 — The core's memory of conversations only grows

**Done:** #38

- **Severity:** minor · **Status:** reported
- **Where:** `packages/core/src/conversations/conversations.service.ts:182,357` (`#works` has no `delete`); `packages/core/src/agents/agent-turns.ts:150` (`#turns` keeps a turn that the service ended while the agent ignores the stop).
- **Correction:** drop a conversation's work when it has no running turn, no failure to record and no timer; drop the entry of `#turns` when the service ends the turn.
- **Done when:** tests see both maps empty after a turn ends, and after a `create()` that fails.

### ROB-5 — A crash of the agent does not close Codex

**Done:** #39

- **Severity:** medium · **Status:** confirmed (no handler); the triggers are latent
- **Where:** `packages/agent/src/main.ts` has no `uncaughtException` nor `unhandledRejection` handler. Two latent triggers: `ws.close(code, String(error))` at `packages/agent/src/core-connection/connection.ts:255` throws a `RangeError` above 123 bytes; `hello()` is parsed inside the `open` handler (line 180).
- **Problem:** a throw in a listener ends the process without `CodexSession.close()`: this is the loss of the login that the renewal logic exists to prevent.
- **Correction:** a handler that logs the name of the error, closes the session within the shutdown budget, then exits with an error code; cap the close reason at 123 bytes.
- **Done when:** a test of the extracted shutdown function sees Codex closed after a thrown error; a test sees a long close reason shortened.

### ROB-6 — The shutdown budget of 75 seconds forgets a start in progress

**Done:** #39 (the budget is now 94 seconds, and 110 in the Compose file)

- **Severity:** medium · **Status:** to confirm
- **Where:** `packages/agent/src/main.ts:55`; `packages/agent/src/drivers/codex-session.ts:329-339` (`#shutDown` awaits `#transition` first, up to 30 seconds for `initialize`).
- **Problem:** the worst case would be 30 + 51 + 12 = 93 seconds, so `process.exit` could cut a renewal. `stop_grace_period` of the Compose file is 90 seconds.
- **Correction:** check the sum with a test on fake timers; then either count the start in the budget, or give up the start at once on a shutdown. Update `docs/` and the Compose file if the bound changes.
- **Done when:** a test closes the session during `initialize` then a renewal, and sees it end inside the budget that `main.ts` grants.

### ROB-7 — The agent's delay between attempts goes back to one second at each welcome

**Done:** #39

- **Severity:** minor · **Status:** confirmed
- **Where:** `packages/agent/src/core-connection/connection.ts:240`.
- **Problem:** a welcome followed by a close, or a constant refusal, makes the agent connect again about every second, for ever. The doubling, the bound of 30 seconds and the reset have no test.
- **Correction:** reset the delay only once the connection has lasted some time; test the three behaviours with fake timers.

### ROB-8 — A wrong `SHEPOD_CORE_URL` stops the agent

**Done:** #39

- **Severity:** minor · **Status:** reported
- **Where:** `packages/agent/src/core-connection/connection.ts:173` (`new WebSocket` throws during the start); `readConfig` does not check the address.
- **Problem:** `AGENTS.md` says that what is missing makes `/readyz` answer 503 and never stops the process.
- **Correction:** check the address in `readConfig` or in `listMissingRequirements`, so that it is listed as a missing requirement.

### ROB-9 — Some errors at the start of the core leave the JSON logs

**Done:** #38

- **Severity:** minor · **Status:** reported
- **Where:** `packages/core/src/main.ts:28` calls `readConfig` outside the `try` of lines 34-43; `packages/core/src/agents/agent-socket.service.ts:44-46` has no `error` listener for a port already in use.
- **Correction:** `main.ts` is wiring and has no test: move what can be moved into a tested function, and check the rest with a real run.

### ROB-10 — A check without a repository answers "failed"

**Done:** #38

- **Severity:** minor · **Status:** confirmed
- **Where:** `packages/core/src/configuration/configuration.service.ts:247-253`: the outcome starts at `failed`, and the `if` is skipped when no repository is set.
- **Correction:** decide the right answer for `POST /api/configuration/check` without a repository (a refusal, or an outcome of its own), then test it.

### ROB-11 — Two cores on one database fail each other's turns

- **Severity:** minor · **Status:** reported
- **Where:** `packages/core/src/database/typeorm-conversation-store.ts:69-75`: `open()` fails every unfinished turn. A rolling update of Kubernetes starts the second core before the first ends.
- **Correction:** `pg_try_advisory_lock` at the start, held for the life of the core and reported by `/readyz`; say in `docs/installation.md` that one core runs at a time.

### ROB-12 — A stop does not always end a turn (waits for DEC-1)

- **Severity:** medium · **Status:** reported
- **Where:** `packages/agent/src/core-connection/connection.ts:229-231` (an unreadable message of the core is only logged); `packages/agent/src/turns/turn-runner.ts:129-138` (`stop` ignores an unknown turn); `packages/core/src/conversations/conversations.service.ts:236-250` (the core's `stop` only forwards).
- **Problem:** a `turn_start` that the agent drops leaves the turn `running` for ever, and the conversation blocked until the agent connects again.
- **Correction:** the agent answers a `turn_stop` of an unknown turn with `stopped`, and an unreadable `turn_start` whose turn can be read with `failed`. Both change the protocol: raise its version.

### ROB-13 — A stored event that cannot be read blocks its conversation (waits for DEC-2)

- **Severity:** medium · **Status:** reported
- **Where:** `packages/core/src/database/typeorm-conversation-store.ts:441-448` returns the stored JSON without validation.
- **Correction:** validate or convert on read in the store, once DEC-2 says how an old event is read.

### ROB-14 — Small weaknesses of the core, noted for later

- **Severity:** minor · **Status:** reported
- `/readyz` pings the data source only, so it says ready while `store.open()` still recovers.
- No index for `turns.state` nor `conversations.updated_at`.
- `RECOVERY_TIMEOUT_MS = 30 s` (`typeorm-conversation-store.ts:44`) misleads: each statement is still bounded at 4 to 5 seconds.
- The agents' list is read again only inside `authenticate` (`registry.ts:86`): a removed agent stays in `/api/agents` until some agent connects.
- An upgrade without authentication that carries any bearer triggers a synchronous `readFileSync` and a log line (`secrets.ts:109`).
- `read-configuration.ts` scans the whole tree again in `filesOf`, `checkFolder` and `findFile` for each folder, synchronously: index it once.
- The core logs nothing when a turn starts, ends or fails, nor its duration; there is no metric.
- Text is stored as one row per 100 ms for ever (`packages/core/src/conversations/text-batcher.ts:4`).

## CI and supply chain

### CI-1 — The security rules are proven by scripts that nothing runs

**Done:** #37

- **Severity:** major · **Status:** confirmed
- **Where:** `packages/agent/package.json:34-36` (`check:codex`, `check:questions`, `check:read-only`); none is in `pnpm check` nor in `.github/workflows/ci.yml`. They need no token.
- **Problem:** `AGENTS.md` says that no unit test can prove that a `read-only` profile runs no command. A change of the SDK's version can break it without anyone seeing.
- **Correction:** a CI job that runs the three scripts when `pnpm-workspace.yaml`, `packages/agent/src/drivers/**` or `packages/agent/src/turns/**` change, and every night.
- **Also:** `packages/agent/scripts/check-read-only.ts:256-271` builds the SDK's options by hand, apart from the driver's (`packages/agent/src/drivers/claude.ts:84-94`): extract one function used by both. The script runs with an empty `HOME` (line 190): add the routes of the user's level (`~/.claude/settings.json`, MCP servers of `~/.claude.json`, `~/.claude/agents`) that an earlier turn with full access may have left.

### CI-2 — What is published is never started

**Done:** #37

- **Severity:** major · **Status:** reported
- **Where:** tests and `pnpm dev` run SWC's output (`packages/core/vitest.config.ts:8-10`, `scripts/register-swc.ts`); the images and the npm packages ship `tsc`'s output. The CI builds the images and never starts them (`.github/workflows/ci.yml:102-107`).
- **Problem:** a difference in the decorators' metadata, or a dependency that `pnpm deploy --prod` drops, reaches the users unseen.
- **Correction:** a job that runs `init-secrets.sh`, `docker compose up --wait`, then asserts `/readyz` of the core and `/livez` of the agent; and one that installs the packed agent and starts `shepod-agent`.

### CI-3 — The base images float, and nothing renews the pins

**Done:** #37

- **Severity:** medium · **Status:** confirmed
- **Where:** `Dockerfile:1,5` (`docker/dockerfile:1`, `node:24-trixie-slim`, without a digest), while `.github/workflows/ci.yml:2` says that everything is pinned. No `renovate.json` nor `dependabot.yml`, though the design promises Renovate (`docs/specs/2026-12-18-v1-scope-design.md:452`).
- **Correction:** pin both by digest; add a Renovate configuration that also covers the images named in `ci.yml` and the two SDKs pinned exactly.

### CI-4 — No scan of the images nor of the dependencies

**Done:** #37

- **Severity:** medium · **Status:** reported
- **Problem:** the agent's image holds Claude tokens and ChatGPT logins. Nothing scans it, and there is no `pnpm audit`, SBOM nor provenance.
- **Correction:** a scan step (Trivy or Grype) on both images, `pnpm audit` as a report, and the build attestation of GitHub.

### CI-5 — Small corrections of the CI

**Done:** #37

- **Severity:** minor · **Status:** reported
- gitleaks runs after `pnpm check` (`ci.yml:41-46`): run it first, it is the fastest refusal.
- `.dockerignore` does not list `.dev/`.
- The agent's image has no `HEALTHCHECK` outside Compose.

### CI-6 — Check the rules of the house with a machine (waits for DEC-4)

- **Severity:** minor · **Status:** reported
- **Where:** `eslint.config.ts:72-110` has no rule for the single `return`, the comment on every function, nor the layout of the tests.
- **Correction:** a `no-restricted-syntax` selector for a second `return`, `jsdoc/require-jsdoc`, and a script that compares `test/` with `src/`.

### CI-7 — Nothing fails when a contract changes without its version

**Done:** #37

- **Severity:** medium · **Status:** reported
- **Where:** `packages/common/test/agent-protocol/version/isSupportedProtocolVersion.test.ts` only pins the numbers.
- **Correction:** a test that compares `z.toJSONSchema` of `CoreMessageSchema` and `AgentMessageSchema` with a committed file named after the version; likewise, a test that fails when the SDK's version of the catalog leaves the `claude_code_version` of `test/recordings/`.

## Agent

### AGT-1 — `claudeEnvironment()` removes a list, and passes the rest

- **Severity:** medium · **Status:** confirmed (it is a denylist)
- **Where:** `packages/agent/src/drivers/claude-environment.ts:17-39`.
- **Problem:** anything not listed goes to Claude: `NODE_OPTIONS`, `DEBUG_CLAUDE_AGENT_SDK`, the credentials of a cloud. A new variable of Claude Code that changes the account would pass until someone adds it.
- **Correction:** list what is passed on instead (the system's variables, the proxy and certificate ones that `AGENTS.md` names), or document why the denylist stays.

### AGT-2 — The settings of the working folder

**Closed without a correction:** the owner accepts the limit, which is documented (DEC-3).

### AGT-3 — `CLAUDE.md` is read through a link

**Done:** #39

- **Severity:** minor · **Status:** reported
- **Where:** `packages/agent/src/drivers/claude-profile.ts:82-90`; the Codex twin checks that the file stays in the folder (`packages/agent/src/drivers/codex.ts:278-291`).
- **Correction:** one `readInstructions` for both drivers, with the check.

### AGT-4 — `install()` trusts a digest without computing it

**Done:** #39

- **Severity:** minor · **Status:** reported
- **Where:** `packages/agent/src/profile/profile-store.ts:85-91`.
- **Problem:** a wrong pair of digest and content poisons the later configurations that leave the content out.
- **Correction:** hash the content and refuse the configuration when the digest differs.

### AGT-5 — The temporary file of Codex's settings may be written through a link

**Done:** #39

- **Severity:** minor · **Status:** reported
- **Where:** `packages/agent/src/drivers/codex-settings.ts:176-178`: written after an `rm`, without the `wx` flag. Also `packages/agent/src/config/disk-lock.ts:50-51`: `~/.shepod` is safe from links, but `agent.lock` itself is opened through one.
- **Correction:** open both with a flag that refuses an existing file or a link; then run `check:codex`.

### AGT-6 — A thrown error of a driver is not redacted

**Done:** #39

- **Severity:** minor · **Status:** reported
- **Where:** `packages/agent/src/turns/turn-runner.ts:216-217`. The redactor covers the events of both drivers, but not encoded forms nor pieces under 16 characters.
- **Correction:** pass the message of a thrown error through the redactor of the turn, or send a fixed message.

### AGT-7 — Other checks that are skipped

**Done:** #39

- **Severity:** minor · **Status:** reported
- The effort of a profile is not checked when Codex's list of models is unknown (`packages/agent/src/drivers/codex.ts:266-275`), while a setting that Codex cannot apply must be refused.
- A Claude login under `CLAUDE_CONFIG_DIR` is not flagged on a Codex agent (`packages/agent/src/config/credentials.ts:47`).
- A lost thread is recognized by Codex's English wording (`codex.ts:38,227`): fragile at the next version.
- `stop()` during a connection logs a false "core unreachable" (`connection.ts:103,288`).

### AGT-8 — A comment that the code contradicts

**Done:** #39

- **Severity:** minor · **Status:** reported
- **Where:** `packages/agent/src/turns/turn-runner.ts:98` says that the rules are a snapshot, but `prepare()` installs the newest files (line 201): a waiting turn mixes two configurations.
- **Correction:** decide which is right, then correct the code or the comment, with a test.

## Front end

### FRT-1 — An event that cannot be read opens the stream again every three seconds, for ever

**Done:** #39

- **Severity:** major · **Status:** confirmed
- **Where:** `packages/front/src/lib/conversation-stream.ts:91-96,119-121`.
- **Problem:** the stream closes, then opens again after a fixed delay and without `Last-Event-ID`: the core sends the whole history again, which fails at the same event. Each open tab repeats this without a pause nor an end.
- **Correction:** once the same event fails twice, stop, or wait longer each time; the notice that offers a reload is already shown.
- **Done when:** a test with the fake `EventSource` counts the openings after an unreadable event.

### FRT-2 — The lists go stale in silence (waits for DEC-2 for its cause)

**Done:** #39 (the symptom; its cause waits for DEC-2)

- **Severity:** medium · **Status:** reported
- **Where:** `packages/front/src/lib/workspace-reader.ts:57-71`, `packages/front/src/lib/agents.ts:11-14`.
- **Problem:** when the list of agents or of conversations cannot be parsed, or the core answers 500, the old lists stay, with nothing shown, and the header still says that the core is ready.
- **Correction:** keep the time of the last good read, and show that the lists are out of date.

### FRT-3 — The logic of the conversation lives in a component, without a test

**Done:** #39

- **Severity:** medium · **Status:** reported
- **Where:** `packages/front/src/lib/components/ConversationPanel.svelte:93-143,162-210` (369 lines: stream, frames, `send`, `answer`, `stop`); also `QuestionCard.svelte:49-66`, `routes/(app)/+page.svelte:36-41,65-81`, `Sidebar.svelte:32-49`, and the polling of `routes/(app)/+layout.svelte:70-93`.
- **Problem:** `AGENTS.md` says that the logic lives in `src/lib/` and that the components only display it. About 1,900 lines of Svelte have no test at all.
- **Correction:** move the orchestration to classes of `src/lib/`, as `WorkspaceReader` does, with their tests.

### FRT-4 — Small faults of the front end

- **Severity:** minor · **Status:** reported
- The session is read at every navigation and at every hover of a link (`routes/+layout.ts:14-22`, preload on hover in `app.html:9`).
- `checkRepository` says "The core cannot be reached" for any status but 200 and 401, and for a contract that breaks (`lib/configuration.ts:51-72`).
- A stream that is half open after a sleep of the machine is not noticed: the view may stay on "is working…". Open it again when the polled state contradicts the view.
- The countdown of a question mixes the server's time with the browser's clock (`lib/conversation-view.ts:148`).
- `applyEvent` accepts a gap in the numbers of the events (`conversation-view.ts:90`).
- `AgentCard.svelte:19` uses the real `disabled`, so the keyboard cannot reach the reason.
- The conversations beyond the 500 listed can be reached only by their address.
- `REFRESH_INTERVAL_MS` is defined twice, and the lists are polled every 10 seconds where the design asks for a stream of events (`docs/specs/2026-12-18-v1-scope-design.md:238`).

## Common

### COM-1 — The version of the protocol protects nothing in practice (waits for DEC-2)

See DEC-2 and CI-7.

### COM-2 — `log()` can throw, or lose its envelope

- **Severity:** minor · **Status:** reported
- **Where:** `packages/common/src/log/log.ts:7`, `packages/common/src/log/json-logger.ts:10`.
- **Problem:** a field named `msg`, `level` or `time` overwrites the envelope; `JSON.stringify` throws on a `BigInt` or a circular value, inside an error path; an `Error` becomes `{}`; an object message becomes `[object Object]`. The calls read today pass plain values.
- **Correction:** write the envelope last, serialize safely, and add the missing tests (`log`, `JsonLogger.error`, `JsonLogger.warn`).

### COM-3 — Some schemas accept more than they mean

- **Severity:** minor · **Status:** reported
- `question_closed` does not tie `reply` to `outcome` (`packages/common/src/agent-protocol/questions.ts:88-97`).
- `AgentSummarySchema` allows `offline` with `needsUpdate`: use a union on `state`.
- `agentVersion` has no `.min(1)` in `front-api/agents.ts:26`, unlike `hello.ts:41`.
- `NameListSchema` allows 65,536 names of 65,536 characters (`agent-protocol/profile.ts:36,119-125`); `PROFILE_BYTES_MAX` is not enforced by `TurnConfigurationSchema` (`profile.ts:145-153`).
- `repository.url` is a plain string (`front-api/configuration.ts:78`), while the front end calls `new URL()` on it.
- Each of these changes a contract: see DEC-2 before.

### COM-4 — Nothing enforces that `common` is safe for a browser

- **Severity:** minor · **Status:** reported
- **Where:** `eslint.config.ts:78`; `tsconfig.base.json` gives `types: ["node"]`.
- **Correction:** an ESLint rule that forbids `node:` imports and Node's globals in `packages/common/src`. Add `"sideEffects": false`, or an entry point for the front end alone: the built front end carries the agents' protocol (about 93 kB).

### COM-5 — Schemas of `status.ts` that nothing uses

- **Severity:** minor · **Status:** reported
- **Where:** `packages/common/src/agent-protocol/status.ts`: `AgentLiveSchema`, `AgentReadySchema`, `AgentStatusSchema` and `LiveSchema` have no test and parse nothing in any module.
- **Correction:** use them where the answers are built, or remove them.

## Tests

### TST-1 — The fake store of the core is a second implementation

- **Severity:** medium · **Status:** reported
- **Where:** `packages/core/test/helpers.ts:573-765` (`InMemoryConversationStore`).
- **Problem:** most tests of the service meet the fake only, and nothing proves that it behaves like the real store.
- **Correction:** one suite of contract tests, run against both stores.

### TST-2 — Assertions on the real clock

- **Severity:** minor · **Status:** reported
- **Where:** `packages/core/test/app/get-api-conversation-events.test.ts:239-250,344,355,358`; `test/database/typeorm-conversation-store/append.test.ts:143`; `test/database/database-connector/beforeApplicationShutdown.test.ts:73`; `test/agents/agent-socket/createAgentServer.test.ts:483`. The agent's connection tests wait one real second.
- **Correction:** wait for an event instead of a duration.

### TST-3 — Paths without a test

**Done:** #39 (the shutdown sequence only)

- **Severity:** minor · **Status:** reported
- Core: `/livez` and `/readyz` with `SHEPOD_STATIC_DIR` set, which is the layout in production; `/readyz` with a database that hangs; `prepareApp`, `TerminusDatabaseHealth.isReady`, `DatabaseModule.register`.
- Agent: the shutdown sequence of `main.ts:191-214` (order and three limits), which is logic behind the "wiring" exemption: extract and test it.
- Front: `describeVersion` with an address that cannot be parsed.
- No measure of coverage, and no test in a browser (the design plans Playwright).

## Documentation and project

### DOC-1 — The installation with npm cannot be followed

- **Severity:** medium · **Status:** reported
- **Where:** `docs/installation.md:380` gives the `npm install --global` command without the `.npmrc` that maps the scope to GitHub's registry, nor the token with `read:packages` that it requires.
- **Also:** `packages/agent/package.json` has no `engines`; the packed packages hold `dist` only, without `LICENSE` (Apache-2.0 §4(a) asks for a copy) nor `README`; the design promises a systemd unit and `shepod-agent doctor` (line 526), which do not exist.

### DOC-2 — Leftovers that mislead

- **Severity:** minor · **Status:** confirmed for the first, reported for the others
- `packages/core/package.json:8-14` exports `./src/app.ts`, which does not exist.
- `packages/front/package.json:9` maps `#lib` to `index.js`; the file is `index.ts`, and it is an empty placeholder.
- `AGENTS.md` says that `index.ts` stays at the root of `src/` in `core` and `agent`; `core` has none.
- `packages/core/src/core.module.ts:40` mentions Hono.
- `docs/specs/2026-12-20-release-workflow-design.md:25` names `shepod-agent-protocol`.
- `README.md:50` does not list `openssl`, which `init-secrets.sh` needs.
- `SHEPOD_OPENAI_API_KEY` and `CODEX_HOME` are documented but absent from the `dev.env.example` files.

### DOC-3 — The pull requests cannot be reviewed

- **Severity:** medium · **Status:** reported
- **Where:** #35 adds 16,948 lines in 179 files, #20 17,153 in 247, #19 9,349 in 163; none has a review.
- **Correction:** one pull request per layer (contract, core, agent, front, documentation), in that order.

### DOC-4 — What an open-source project usually has

- **Severity:** minor · **Status:** reported
- No `CONTRIBUTING`, code of conduct, issue or pull request template, nor changelog; no release with a version (0.1.0 everywhere).
- `spikes/` holds 1,129 of the 1,818 tracked files (930 generated schemas): they are installed and linted, but their tests are outside `pnpm check`.

## Rule violations

Small, and safe to correct by module. None changes a behaviour, so the existing tests must stay green without a new one.

### CLN-1 — Core

- **Abbreviations:** `wss` and `ws` (`agents/agent-socket.ts:58,84,131`); `env` (`config/config.ts:52,67,103,113`, `config/secrets.ts:35,55,74,91`, `configuration/git-repository.ts:266`); `args` (`git-repository.ts:194,264`).
- **Magic strings:** `"json"` (`core.module.ts:170,172`); `"base64"` (`configuration.service.ts:205`, `read-configuration.ts:140`, `git-repository.ts:228`); `"hex"` (`configuration-sender.ts:57`); `"base64url"` (`session-cookies.ts:83`); `"git"` and `"SIGKILL"` (`git-repository.ts:272,280`).
- **Constants defined twice:** `NUL_CHARACTER`, `NOT_CONNECTED_CODE`, `SEPARATOR`, `ID_PARAMETER`, `StatusSetter`, the page size of 500, and `DIGEST_ALGORITHM`, which shadows the one of `common`.
- **Exported types without a comment:** `repository-configuration.ts:65-68`, `configuration-content.ts:25`, `AgentConnection.close` (`registry.ts:40`).
- **Tests:** four tests of `test/conversations/conversations-service/addTurn.test.ts` (about lines 272-349) never call `addTurn`.

### CLN-2 — Agent

- **Magic strings used in several places** in `drivers/codex-session.ts`: the kinds `"open"`, `"held"`, `"unconfirmed"`, `"refused"` (lines 92, 347-351, 376-387) and the subjects of `StateLog` (414-748). Also `"initialize"` and `"initialized"` outside `CodexMethod` (`codex-process.ts:164,169`), and `"ENOENT"` twice.
- **Abbreviations:** `env` (`config/config.ts:78-153`, `config/secrets.ts:22-37`); `ws` throughout `core-connection/connection.ts`.
- **Casts without a check:** `JSON.parse(...) as { version: string }` (`main.ts:77`); `error as NodeJS.ErrnoException` (`codex-session.ts:416`, `codex-process.ts:99`, `codex-settings.ts:111`, `codex-login-tracker.ts:96`), while `disk-lock.ts:61-65` checks properly.
- **Magic numbers:** `2 **` (`start-failures.ts:33`), `- 2` (`codex-running-turn.ts:35`), `"0.0.0"` (`codex-process.ts:34`).
- **Missing comments:** `CodexAccountValue`, `PhaseValue`, `LogLevel`, `MINUTE_MS`, `SECOND_MS`, the schemas of `codex-events.ts:64-72`.
- **Duplicated between the two drivers:** `toTextEvents`, `PARAGRAPH_BREAK` (three copies), `INSTRUCTIONS_MAX_LENGTH`, the loops from a choice to its label, and the "not ready" message.
- **Names:** a local `describeError` in `drivers/claude.ts:179` shadows the shared one; `src/index.ts` exports `helloMessage`, which nothing imports.
- **Tests:** `describe("StartCodex")` for the exported `createStartCodex`; nested `describe`s in `codex/runTurn.test.ts` and `question-desk/answer.test.ts:110`.

### CLN-3 — Front end and common

- **Retyped values:** the log levels (`common/src/log/log.ts:3`, `json-logger.ts:10,15,20`); `"visible"`, `"POST"` and `"DELETE"` in the front end's `lib/`.
- **Messages written more than once:** "The core cannot be reached…" (`lib/conversations.ts:41`, `session.ts:135`, `configuration.ts:53`); "Your session has ended…" (`conversations.ts:186`, `configuration.ts:68`).
- **Constants defined twice:** `COUNT_FORMAT`, and `SECOND_MS` against `MILLISECONDS_PER_SECOND`.
- **Abbreviation:** `msg` as a parameter (`common/src/log/log.ts:4`).
- **Exported inferred types without a comment** in `common`, systematically (`agent-messages.ts:33-34`, `turns.ts:118-121`, `status.ts:58-61`).
- **Names that collide:** `AgentState.svelte` with `AgentState` of `common`; `TurnView.svelte` with the `TurnView` type; `ReadyStatus` (core) with `ReadinessStatus` (agent).
- **Markup repeated** that deserves a component: the main button and the alert.

## What this review did not do

- No reviewer ran the real Claude Code or the real Codex: DEC-3 and ROB-6 rested on reading only. DEC-3 was tried afterwards.
- The phone layout was left out, at the owner's request.
- The fidelity of the front end to the design artifact was not judged.
- Whether the published images are public was not checked.
- The `reported` findings were found by one reviewer and not read a second time: see [how to use this report](#how-to-use-this-report).
