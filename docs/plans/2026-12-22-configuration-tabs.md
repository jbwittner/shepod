# Configuration Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the "Configuration" page into "Repository" (declared agents, then skills) and "Connected agents".

**Architecture:** The core lists the repository's skills while it reads a commit, stores them with the version, and serves them without their documents. A layout in the front end reads the configuration once for both tabs, each of which is a route.

**Tech Stack:** zod, NestJS, SvelteKit (Svelte 5), Tailwind 4, Vitest.

**Spec:** [2026-12-22-configuration-tabs-design.md](../specs/2026-12-22-configuration-tabs-design.md)

## Global Constraints

- `AGENTS.md` applies: a failing test first, one test file per method, a single `return`, no `any`, comments of two lines at most.
- At most 200 skills listed, and 1 MiB of unused `SKILL.md` files.
- No change of the core ↔ agent contract. No unused skill may stop an agent.
- `pnpm check` passes before the pull request.

## Review Focus

- Two folders hold skills of the same name: each opens its own document.
- A folder of skills is assigned as a group: its skills are "used", the group itself is not a line.
- A `SKILL.md` inside another skill's folder is a file of that skill, not a skill.
- The open row disappears in a new version: it closes, and nothing old stays shown.
- The core is older than the page or the stored version has no skills: the page shows an empty list, not an error.

---

### Task 1: The contract

**Files:** modify `packages/common/src/front-api/configuration.ts`, `paths.ts`; tests in `packages/common/test/front-api/configuration/` and `paths/`.

**Produces:**

- `SKILL_LIST_MAX = 200`
- `RepositorySkillSchema`: `{ folder, name, description?, error?, users: string[] }`, type `RepositorySkill`
- `ConfigurationSchema` gains `skills: RepositorySkill[]` (default `[]`) and `isSkillListCut?: boolean`
- `SkillDocumentSchema`: `{ folder, document }`, type `SkillDocument`
- `CorePath.configurationSkill = "/api/configuration/skill"`, `SKILL_FOLDER_PARAMETER = "folder"`, `ConfigurationPath.skill(folder)`: the address with the folder encoded in its query

- [ ] Tests: a configuration without `skills` gives `[]`; 201 skills are refused; `ConfigurationPath.skill("skills/a b")` is `/api/configuration/skill?folder=skills%2Fa%20b`.
- [ ] See them fail, implement, see them pass, commit.

### Task 2: Read the skills of a commit

**Files:** create `packages/core/src/configuration/list-skills.ts`; modify `read-configuration.ts`, `repository-configuration.ts`; test `test/configuration/list-skills/listSkills.test.ts`, `readConfiguration.test.ts`, `unpackConfiguration.test.ts`.

**Produces:**

- `RepositoryConfiguration` gains `skills` (default `[]`): `{ folder, name, description?, document?, error?, users }`, and `isSkillListCut?: boolean`
- `listSkills(tree: RepositoryTree, agents: AgentConfiguration[]): Promise<{ skills: ListedSkill[]; isCut: boolean }>`

An agent uses a skill when one of its folders (`skillFolders`, or `skills/` in its profile) is the skill's folder, or its parent and not a skill itself. This holds for a refused agent too. The other candidates are the `SKILL.md` under the root `skills/`, unless a folder above them is a skill. Used skills are kept first when the list is cut; the result is sorted by folder. A `ConfigurationError` stays on its skill, any other error is thrown.

- [ ] Tests: used, unused, group, a profile's own, nested, same name twice, refused agent, missing description, symbolic link, 201 skills, more than 1 MiB unused; an unreadable unused skill leaves the agents ready; a stored version without `skills` is read.
- [ ] See them fail, implement, see them pass, commit.

### Task 3: Serve them

**Files:** modify `configuration.service.ts`, `configuration.controller.ts`; tests `view.test.ts`, `skillOf.test.ts`, `test/app/get-api-configuration.test.ts`, `get-api-configuration-skill.test.ts`.

**Produces:** `ConfigurationService.skillOf(folder: string): SkillDocument | undefined`; `view()` gives `skills` without documents, and only the agents of `shepod.yaml`.

- [ ] Tests: `po`, known but not listed, is not in `view().agents` while `resolve("po")` still refuses it; `view()` is empty when nothing was read; the route gives 200, 404 for an unknown folder, an unreadable skill or no parameter, 401 when signed out.
- [ ] See them fail, implement, see them pass, commit.

### Task 4: The front end's logic

**Files:** create `packages/front/src/lib/connected-agents.ts`; modify `configuration.ts`, `configuration-reader.ts`; tests beside.

**Produces:**

- `readSkillDocument(folder: string, fetcher: Fetcher): Promise<string | undefined>`; `versionProblem(configuration): string | undefined`; `skillFoldersOf` goes away
- `ConfigurationReader.toggleAgent(name)` and `toggleSkill(folder)`, which replace `choose`; `ConfigurationView.opened: OpenedRow | undefined`
- `connectedAgents(agents, configuration): { lines: ConnectedLine[]; problem?: string; warningCount: number }`

- [ ] Tests: opening a second row closes the first; a second click closes; a late answer for a closed row is ignored; a row missing from a new version closes. `connectedAgents`: listed, not listed, refused, unknown to the core, offline (not counted), no repository, unusable or unread version (one problem, count 1).
- [ ] See them fail, implement, see them pass, commit.

### Task 5: The two tabs

**Files:** create `packages/front/src/lib/configuration-context.ts`, `routes/(app)/configuration/+layout.svelte`, `configuration/agents/+page.svelte`; modify `configuration/+page.svelte`, `(app)/+layout.svelte`, `AgentProfileView.svelte`.

- [ ] The layout owns the reader, the title and the tabs; "Repository" holds the version, "Fetch" and both lists; the header's link stays current on both.
- [ ] Look at both tabs in a browser with a real core, wide and at 375 px, dark and light, then commit.

### Task 6: Documentation and pull request

- [ ] `docs/profiles.md` and "What the user sees" of the profiles design; `pnpm format`, `pnpm check`; push and open the pull request.
