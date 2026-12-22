# Agent profiles, step 1: read and push — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the core reads profiles and skills from a Git repository, gives each agent its own with every turn, and shows them on a read-only "Configuration" page.

**Architecture:** the core runs the `git` binary into a temporary bare repository, without a checkout, and validates the tree of one commit into one JSON document kept in Postgres. Each turn resolves its configuration once: default, ready or refused. The agent writes the skills and sub-agents as a local Claude plugin for the turn, then deletes them.

**Tech Stack:** zod contracts, NestJS, TypeORM and Postgres, `git`, `yaml`, Claude Agent SDK 0.3.353, SvelteKit.

**Spec:** [2026-12-22-profiles-design.md](../specs/2026-12-22-profiles-design.md), step 1 of its "Delivery". Proposals (`propose_change`), the provider and the GitHub App are step 2: their variables do not exist yet.

## Checked against the installed SDK

A fake API and the real Claude Code binary (`scripts/check-read-only.ts`, Task 6) settled what the spec left open:

- **`tools` limits sub-agents too,** and `disableAllHooks` and `disableSkillShellExecution` are honored through `settings`: hooks of a repository, of a skill, and commands embedded in a skill do not run.
- **Two more routes were found and are closed:**
  - the `apiKeyHelper` of a repository's settings runs a command whatever the hooks' setting: a read-only agent does not load the repository's settings (`settingSources: []`), and the driver adds the repository's `CLAUDE.md` after `SOUL.md` itself;
  - a sub-agent asked with `isolation: "worktree"` writes a copy of the repository: refused by the rule `Agent(isolation:worktree)`.
- **`snapshot: false` works on a conversation created without it.**
- **A plugin's skill is named after its folder and prefixed with the plugin's folder name:** the core writes each skill in a folder that has the skill's name, in a plugin folder always named `profile`.
- **`maxTurns` ends with `error_max_turns`,** then the iterator throws; the session can be resumed.

## Global Constraints

- Every rule of `AGENTS.md`: a failing test first, one test file per method, a single `return` at the end, comments of two lines at most, no abbreviation, no magic value.
- Without `SHEPOD_CONFIG_REPOSITORY_URL`, nothing changes: a version 2 agent receives the same message as before, without a new key.
- Bounds: 1 MiB and 200 files per agent, `SOUL.md` 20,000 characters, `description` 200 characters, `maxTurns` 1 to 1,000.
- An error names the file and the setting, never the content. The token appears in no log, error, URL, argument or agent.
- Tests never call Claude nor the Internet.

## Review Focus

1. A `SKILL.md` whose description holds a colon is invalid YAML, yet Claude Code accepts it: it must work (Task 2).
2. The database is not connected yet when the core starts: the configuration must come within seconds, not at the next minute (Task 4).
3. Two agents, or two folders, give skills whose names differ only by case: an error, since a folder may not tell them apart (Task 2).
4. The repository's URL or branch changes between two starts: the stored version of the other one must not be used (Task 4).
5. A waiting turn whose configuration became invalid: it fails with that error, not with "The agent disconnected" (Task 5).

## Tasks

### Task 1: Contracts (`common`)

**Files:** create `src/agent-protocol/profile.ts`, `src/front-api/configuration.ts`; modify `version.ts`, `turns.ts`, `front-api/agents.ts`, `front-api/conversations.ts`, `front-api/paths.ts`, `index.ts`.

**Produces:**

- `PROTOCOL_VERSION = 3`, `PROFILES_PROTOCOL_VERSION = 3`; `TURNS_PROTOCOL_VERSION` stays 2.
- `ProfileSettingsSchema` (strict: `description?`, `model?`, `effort?`, `maxTurns?`, `permissions` default `all`), `Effort`, `Permissions`, `CommitSchema`, `isProfileFilePath(path): boolean`.
- `TurnConfigurationSchema`: `{ commit, settings, soul?, files: { path, content (base64), isExecutable }[] }`; `TurnStart.configuration?`.
- `ConfigurationSchema`, `ConfigurationCheckSchema` (`outcome`: `new_version`, `unchanged`, `failed`), `AgentProfileSchema`; `CorePath.configuration`, `CorePath.configurationCheck`, `configurationAgentPath(name)`.
- `AgentSummary` gains `description?`, `model?`, `configurationError?`; `ApiErrorCode.agentNotConfigured`; the event `turn_started` gains `commit?`.

- [ ] Tests, seen failing: a turn with and without a configuration; paths `../x`, `/x`, `skills/../x`, `other/x`, `skills\x` refused; each bound; an unknown setting refused.
- [ ] Implement, run, commit.

### Task 2: Reading a tree (`core/src/configuration/`)

**Files:** create `repository-tree.ts` (types), `repository-configuration.ts` (stored schema), `yaml-reader.ts`, `skill-reader.ts`, `subagent-reader.ts`, `read-configuration.ts`; add `yaml` and `zod` to the core.

**Produces:** `readConfiguration(tree: RepositoryTree, commit: string): Promise<RepositoryConfiguration>`; it never throws for a wrong content. `RepositoryTree = { files: TreeFile[]; read(files: TreeFile[]): Promise<Buffer[]> }`.

- [ ] Tests, seen failing: every line of the spec's "The repository", "A profile" and the first three of "Errors"; Review Focus 1 and 3; a link and a submodule; the bounds; no error quotes a content.
- [ ] Implement. Sub-agents are written again from their checked values, so that Claude Code cannot read more than what was checked.
- [ ] Run, commit.

### Task 3: Fetching (`git-repository.ts`)

**Produces:** `GitRepository` with `latestCommit(signal): Promise<string>` and `readTree(signal, work: (commit, tree) => Promise<Result>): Promise<Result>`; both reject with `RepositoryError`, whose message is made for the user.

- The token goes through `GIT_CONFIG_*` variables as a header limited to the repository's origin. Redirects are refused. Git's own words never go further.
- [ ] Tests, seen failing, against `git http-backend` served by the test: public, with a token, token refused, unknown repository, unknown branch, a host that never answers, an executable file, a link; the token in no argument and no error.
- [ ] Implement, run, commit.

### Task 4: Keeping and checking

**Files:** create `configuration-store.ts`, `configuration.service.ts`, `database/typeorm-configuration-store.ts`, `migrations/2-create-configuration.ts`; modify `database-options.ts`, `entities.ts`, `database.module.ts`, `config.ts`, `secrets.ts`, `core.module.ts`, `main.ts`, `dev.env.example`.

**Produces:** `ConfigurationService`: `check(): Promise<ConfigurationCheck>`, `view(knownAgents): Configuration`, `profileOf(agent): AgentProfile | undefined`, `resolve(agent): ResolvedConfiguration`, `describe(agent)`.

- [ ] Tests, seen failing: startup, each minute, never two at once, unchanged, failed then recovered, restart with the host down, Review Focus 2 and 4, saved before it is used, variables without the URL refused, a URL with credentials refused without quoting it.
- [ ] Implement, run, commit.

### Task 5: Turns (`agent-turns.ts`, `conversations.service.ts`)

- `TurnGateway.configurationOf(agent): ResolvedConfiguration`, called once per turn; `ConversationStore.startNextTurn(id, commit?)` stores the commit in the event `turn_started`.
- [ ] Tests, seen failing: a refused agent, a version 2 agent refused only with a repository, the configuration and the commit sent, the message unchanged without a repository, Review Focus 5.
- [ ] Implement, run, commit.

### Task 6: The agent

**Files:** create `turns/profile-folder.ts`, `drivers/claude-profile.ts`, `scripts/check-read-only.ts`; modify `turn-runner.ts`, `agent-driver.ts`, `claude.ts`, `claude-messages.ts`, `connection.ts`.

- The folder is `<home>/profiles/<conversation>/profile`: the same for every turn of a conversation, so that the paths its history quotes stay valid; emptied before the turn, deleted after.
- [ ] Tests, seen failing: files, executable bit, leftovers removed, deleted after a failure, a path outside refused; the driver's options with no profile, with a profile, with `read-only`; the `maxTurns` message.
- [ ] Implement, run the script on the host and in the Linux image, commit.

### Task 7: Routes

- `GET /api/configuration`, `POST /api/configuration/check`, `GET /api/configuration/agents/:name`; `GET /api/agents` gives the description, the model and the error.
- [ ] Tests, seen failing: each route with and without a repository, 401 without a session, 404 for an unknown agent. Implement, commit.

### Task 8: The page

- [ ] Draw the page in the design first, in the two themes, as the spec asks.
- [ ] Tests of `src/lib/configuration.ts`, seen failing: columns, cells, the words of the last check and of "Fetch". Then `routes/(app)/configuration/+page.svelte`, the link in the header and the agent's card. Commit.

### Task 9: Deployment, documentation, real run

- [ ] `git` in the core's image; compose, `docs/configuration.md`, `docs/profiles.md`, `AGENTS.md`, `README.md`.
- [ ] `pnpm check`. Then a real run with the images, a local Git host over HTTPS and a fake API: two agents that share a skill, a change between two turns, an invalid commit then its fix, the host cut off then the core restarted, a private repository; the token searched for in every log.
