# The provider of an agent: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** each agent says which provider runs its turns and with which default model, checks that it has this provider's credential and no other, and the core and the front end follow it.

**Architecture:** the agent reads `SHEPOD_PROVIDER` and `SHEPOD_MODEL`, reports what is wrong through `listMissingRequirements()`, and announces both in its `hello`. The core keeps them, offers the models of that provider, and sends the model chosen for a message in `turn_start`. Both settings leave `profile.yaml`, whose repository goes to version 2.

**Tech Stack:** zod, NestJS, the Claude Agent SDK, SvelteKit, `yaml`.

**Spec:** [2026-12-22-agent-provider-design.md](../specs/2026-12-22-agent-provider-design.md), step 2 of its "Order of work".

## Global Constraints

- The code goes on its own branch, `feat/agent-provider`, and its own pull request: from `main` once the branch of this plan, `docs/codex-plan`, is merged, or stacked on it until then.
- Every rule of `AGENTS.md`: a failing test first, one test file per method, one `return` at the end, a comment of two lines at most on every function, no magic value. `pnpm check` passes at the end of every task.
- Providers: `claude-code` and `codex`, never `claude`. **An agent accepts only `claude-code` in this plan:** with `codex`, it is not ready.
- `SHEPOD_PROVIDER` and `SHEPOD_MODEL` are required, without a default. A wrong one never stops the process: `/livez` answers 200, `/readyz` 503, and the front end shows the reason.
- A wrong profile leaves `/readyz` at 200: the core refuses the messages and says why.
- `PROTOCOL_VERSION` becomes 5. An agent of version 4 still connects, but takes no turn and receives no configuration, with or without a repository.
- The core reads only `version: 2` of `shepod.yaml`.
- No credential appears in a log, an error or a message: only the name of its variable or the path of its file.
- A new variable goes in `dev.env.example`, `docs/configuration.md` and `compose.yaml` in the same commit.
- No migration of the database: a stored configuration that this core cannot read is read again from Git.

## Review Focus

- An agent updated without the two new variables: it starts, shows as not ready, and names both variables (Task 2).
- A core updated before its agents: a version 4 agent stays connected, shows "needs updating", and never receives a message that it cannot read (Task 3).
- A core that starts on a database written by the previous one, while Git does not answer: it starts, and its agents say that the repository was not read (Task 4).
- A credential to remove, then removed while the agent runs: the core takes messages again within seconds, without a restart (Task 3).
- A sub-agent whose description holds a colon, a quote or a line break: its other limits still reach Claude Code; with `---`, the core refuses it and names the file (Task 5).

## Out of scope

The Codex driver, the check of a Codex agent's credentials, the example profile for Codex, the list of models that a Codex agent sends, and the selector's warning about its history: all in the next plan. `trustedRepositories`: with the worktrees.

---

### Task 1: Contract, version 5

Additions only: `provider` and `model` leave the profile in Task 4.

**Files:**

- Create: `packages/common/src/agent-protocol/provider.ts`, `packages/common/src/agent-protocol/agent-messages.ts`
- Modify: `packages/common/src/agent-protocol/{hello,turns,version,message-type}.ts`, `packages/common/src/index.ts`
- Test: `packages/common/test/agent-protocol/provider/{isModelOf,isModelOfAnother}.test.ts`, `packages/common/test/agent-protocol/agent-messages/AgentMessageSchema.test.ts`, the existing `HelloSchema`, `TurnStartSchema` and `isSupportedProtocolVersion` tests

**Interfaces:**

- Produces:
  - `AgentProvider = { claudeCode: "claude-code", codex: "codex" }`, `type AgentProviderValue`, `AgentProviderSchema`.
  - `isModelOf(provider: AgentProviderValue, model: string): boolean`: a full name of this provider. Claude Code keeps today's `FULL_MODEL_NAME_PATTERN`; Codex: `/^gpt-[0-9][a-z0-9.-]*$/`.
  - `isModelOfAnother(provider: AgentProviderValue, model: string): boolean`: the name starts like another provider's models (`claude-`, `gpt-`). An alias such as `opus` belongs to nobody.
  - `HelloSchema` gains `provider: AgentProviderSchema.optional()` and `model: ModelNameSchema.optional()`.
  - `TurnStartSchema` gains `model: ModelNameSchema.optional()`: the one chosen for the message.
  - `MessageType.agentUpdate = "agent_update"`; `AgentUpdateSchema = { type, missing: MissingItemsSchema, models?: { name: ModelName; efforts: Effort[] }[] }`, at most `AGENT_MODELS_MAX = 64` models. It replaces what the agent said before, without a new connection; without `models`, the list stays as it was.
  - `AgentMessageSchema`: `TurnEventSchema` or `AgentUpdateSchema`, by `type`. Everything an agent sends after its `hello`.
  - `PROTOCOL_VERSION = 5`.

- [ ] **Step 1: Write the failing tests**

```ts
expect(isModelOf("claude-code", "claude-opus-5-6")).toBe(true);
expect(isModelOf("claude-code", "claude-opus-latest")).toBe(false);
expect(isModelOf("claude-code", "opus")).toBe(false);
expect(isModelOf("claude-code", "gpt-6.3-astra")).toBe(false);
expect(isModelOf("codex", "gpt-6.3-astra")).toBe(true);
expect(isModelOf("codex", "claude-opus-5-6")).toBe(false);

expect(isModelOfAnother("claude-code", "gpt-5.5")).toBe(true);
expect(isModelOfAnother("claude-code", "opus")).toBe(false);
expect(isModelOfAnother("codex", "claude-opus-5-6")).toBe(true);

const update = {
  type: "agent_update",
  missing: [],
  models: [{ name: "gpt-5.5", efforts: ["low"] }],
};
expect(AgentMessageSchema.parse(update)).toEqual(update);
expect(AgentMessageSchema.safeParse({ ...update, missing: undefined }).success).toBe(false);
```

`HelloSchema`: accepts both fields, accepts their absence, refuses `provider: "claude"`. `TurnStartSchema`: accepts a `model`, refuses one that starts with a dash. `isSupportedProtocolVersion`: 5 and 4 accepted, 3 and 6 refused.

- [ ] **Step 2: Run them, see them fail** — `pnpm --filter @jbwittner/shepod-common test`: the names do not exist.
- [ ] **Step 3: Implement**, with one table of patterns and one of prefixes, typed `Record<AgentProviderValue, …>`, so that a new provider cannot be forgotten.
- [ ] **Step 4: Run `pnpm check`.** The tests of the core and the agent that wrote the version as a number follow.
- [ ] **Step 5: Commit** — `feat: name the provider and the model of an agent in the contract`

---

### Task 2: The agent chooses its provider and checks its credentials

**Files:**

- Create: `packages/agent/src/config/credentials.ts`
- Modify: `packages/agent/src/config/{config,secrets,requirements}.ts`, `packages/agent/src/core-connection/hello.ts`, `packages/agent/src/turns/{agent-driver,turn-runner}.ts`, `packages/agent/src/drivers/{claude-profile,claude-environment,claude}.ts`, `packages/agent/src/main.ts`, `packages/agent/scripts/{check-questions,check-read-only}.ts`, `packages/agent/dev.env.example`, `deploy/compose/compose.yaml`, `docs/configuration.md`
- Test: `packages/agent/test/config/config/{readProvider,readModel,readConfig}.test.ts`, `packages/agent/test/config/credentials/listForeignCredentials.test.ts`, `packages/agent/test/config/secrets/readOpenaiKey.test.ts`, the existing tests of the files above

**Interfaces:**

- Consumes: `AgentProvider`, `isModelOf` (Task 1).
- Produces:
  - `readProvider(env): AgentProviderValue | undefined`: undefined when missing, unknown, or `codex`, through a list `AVAILABLE_PROVIDERS` that the Codex plan extends.
  - `readModel(env, provider): string | undefined`: undefined when missing, or not a full name of this provider. Without a provider, any name of the right form (`ModelNameSchema`) is kept.
  - `AgentConfig` gains both. `AgentSecrets` gains `openaiKey`, read from `SHEPOD_OPENAI_API_KEY`, which `main.ts` deletes from the environment like the others.
  - `listForeignCredentials(provider: AgentProviderValue, secrets: AgentSecrets, home: string): string[]`: what to remove. The disk is looked at on each call.
  - `listMissingRequirements(config: Pick<AgentConfig, "provider" | "model" | "questionTimeout">, secrets, home): string[]`.
  - `helloMessage` takes the provider and the model, and leaves out one that is undefined.
  - `DriverTurn.model: string`, always there: `turn_start.model`, else the agent's default. `TurnRunnerOptions.model: string | undefined`, as in the configuration: a turn that finds neither fails, and never gets a model that nobody chose.
  - `profileOptions(profile, model, folder, canAsk)`: `options.model` is always `model`.

- [ ] **Step 1: Write the failing tests of the settings and the credentials.** The exact items:

| Case, with everything else right                         | `listMissingRequirements` gives                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `SHEPOD_PROVIDER` missing, `claude`, `codex` or `openai` | `variable SHEPOD_PROVIDER: must be claude-code`, and nothing about the credentials     |
| `SHEPOD_MODEL` missing, `opus` or `gpt-5.5`              | `variable SHEPOD_MODEL: a full name, such as claude-opus-5-6`                          |
| no Claude token                                          | `variable SHEPOD_CLAUDE_OAUTH_TOKEN`                                                   |
| `SHEPOD_OPENAI_API_KEY` set                              | `variable SHEPOD_OPENAI_API_KEY to remove: another provider's credential`              |
| `<home>/.codex/auth.json` exists                         | `file ~/.codex/auth.json to remove: a Codex login`; gone on the next call once deleted |
| neither variable set                                     | both items, provider first                                                             |

No item quotes the value of a variable: give `readModel` a value that looks like a token, and check that it is in no item.

- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the turns:**
  - `TurnRunner.start`: a turn without a model reaches the driver with the default one; a turn with a model reaches it with this one;
  - `profileOptions`: the model is set without a profile too;
  - `helloMessage`: both fields, then neither when undefined;
  - `claudeEnvironment`: `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN` are not passed on;
  - `TurnRunner.start`: an agent that lacks something fails the turn with `The agent is not ready, to correct: <items>.` ("it misses" no longer suits an item to remove).
- [ ] **Step 4: Run them, see them fail, implement, see them pass.** The profile's own `model` is ignored by the agent from here, and removed in Task 4; the choice of the message bar, which the core still writes there, works again with Task 3. `main.ts` still builds `ClaudeDriver` every time: the runner refuses the turns while something is missing.
- [ ] **Step 5: Document.** `dev.env.example`: `SHEPOD_PROVIDER=claude-code` and `SHEPOD_MODEL=claude-opus-5-6`, set. `compose.yaml`: `SHEPOD_PROVIDER: claude-code` and `SHEPOD_MODEL: ${SHEPOD_MODEL:-claude-opus-5-6}`, with a line of comment each. `docs/configuration.md`: both variables (required, "not ready without it"), what is refused beside the Claude token, and that the three OpenAI variables are no longer passed on to Claude's commands.
- [ ] **Step 6: Run `pnpm check`, then `check:questions` and `check:read-only`** of the agent: exit code 0 for each. Both build their turns by hand and need a `model`.
- [ ] **Step 7: Commit** — `feat: choose the provider and the default model of an agent with its variables`

---

### Task 3: The core follows the provider of each agent

**Files:**

- Modify: `packages/common/src/front-api/{agents,models,conversations}.ts`, `packages/common/src/agent-protocol/version.ts`, `packages/core/src/agents/{registry,agent-socket,agent-turns}.ts`, `packages/core/src/configuration/configuration.service.ts`, `packages/core/src/conversations/conversations.service.ts`, `packages/core/src/api/agents.controller.ts`, `packages/agent/src/core-connection/connection.ts`, `packages/agent/src/main.ts`, `docs/api.md`
- Delete: `packages/core/test/configuration/configuration-service/requiredProtocolVersion.test.ts`
- Test: `packages/core/test/agents/registry/{accept,list,update,modelsOf}.test.ts`, `packages/core/test/agents/agent-turns/{refusal,modelRefusal,configure,start}.test.ts`, `packages/core/test/agents/agent-socket/createAgentServer.test.ts`, `packages/core/test/conversations/conversations-service/{create,addTurn}.test.ts`, `packages/core/test/app/get-api-agents.test.ts`, `packages/agent/test/core-connection/connection/announceMissing.test.ts`

**Interfaces:**

- Consumes: `hello.provider`, `hello.model`, `AgentMessageSchema`, `turn_start.model` (Task 1).
- Produces:
  - `TURNS_PROTOCOL_VERSION = 5`. `PROFILES_PROTOCOL_VERSION` and `ConfigurationService.requiredProtocolVersion` disappear; `AgentRegistry.list()` takes no argument.
  - `CLAUDE_CODE_MODELS`, today's list of `SELECTABLE_MODELS`, which stays exported under both names until Task 6.
  - `AgentConnection` gains `provider`, `model` and `models: string[]`; `missing` and `models` change with an `agent_update`.
  - `AgentRegistry.update(agent, connection, update: AgentUpdate): void`: ignored when this connection is no longer the agent's.
  - `AgentRegistry.modelsOf(agent): string[]`: `CLAUDE_CODE_MODELS` for `claude-code`, those that the agent sent for `codex`, none without a known provider.
  - The registry keeps the last provider, model and list of models announced by an agent that went offline, in memory only. A new `hello` replaces them, even when it names none.
  - `CoreConnection.announceMissing(missing: string[]): void` (agent): sends an `agent_update` when the core has welcomed this connection and was last told something else, by its `hello` or by an update. `main.ts` calls it every `MISSING_CHECK_INTERVAL_MS = 5000` with `currentMissing()`.
  - `AgentSummary` gains `provider?` and `models: string[]`, at most `AGENT_MODELS_MAX`; its `model` is the agent's default, no longer the profile's.
  - `NewConversationRequestSchema.model` and `NewTurnRequestSchema.model` become `ModelNameSchema.optional()`: which model is allowed depends on the agent.
  - `ApiErrorCode.modelNotOffered = "model_not_offered"`, a 409: `The agent "demo" does not offer the model gpt-5.5.`
  - `TurnGateway.modelRefusal(agent: string, model: string): ApiError | undefined`: undefined when the model is offered, when it is the agent's default, or when the agent is offline, which `refusal()` already tells.

- [ ] **Step 1: Write the failing tests of the registry and the socket:** a hello's provider and model are in `list()`; still there once offline; absent for an agent that never connected; an `agent_update` empties `missing` and `refusal()` then accepts the agent, without a new connection; one from a replaced connection changes nothing; a malformed one is logged once, without its content.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of `CoreConnection.announceMissing`:** nothing is sent before the welcome, nor when nothing changed since the `hello`; a change is sent once; one that happened between the `hello` and the welcome is sent by the next call; after a new connection, only what differs from the new `hello` is sent.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.** `main.ts` clears its timer at shutdown.
- [ ] **Step 5: Write the failing tests of the version:** a version 4 agent is accepted, has `needsUpdate: true`, is refused with `agent_needs_update` both with and without a repository, and its socket receives nothing but the `welcome`, even when a new configuration is read.
- [ ] **Step 6: Run them, see them fail, implement, see them pass.**
- [ ] **Step 7: Write the failing tests of the model of a message:**
  - without a repository, a chosen model reaches the agent in `turn_start.model` (today it is a 409);
  - without a choice, `turn_start` has no `model`;
  - with a repository, the settings sent are the profile's, unchanged by the choice: the same configuration is not sent again;
  - a model that the agent does not offer: 409 `model_not_offered`, nothing stored;
  - a message that waits, whose model is no longer offered when its turn starts: `turn_failed` with the same words, and the next message starts.
- [ ] **Step 8: Run them, see them fail, implement, see them pass.** `withModel()` and `NO_PROFILE_MESSAGE` disappear. The check at the start goes in `#giveTurn`, next to the one of the configuration.
- [ ] **Step 9: Change "it misses" to "to correct"** in the refusal of `AgentTurns`, its tests and `docs/api.md`, as in Task 2. Document there `provider`, `models` and `model_not_offered`.
- [ ] **Step 10: Run `pnpm check`, then commit** — `feat: offer the models of each agent's provider, and refuse an agent that is too old`

---

### Task 4: Version 2 of the configuration repository

**Files:**

- Modify: `packages/common/src/agent-protocol/profile.ts`, `packages/core/src/configuration/read-configuration.ts`, `packages/front/src/lib/configuration.ts`, `examples/agents-config/` (`shepod.yaml`, both `profile.yaml`, `README.md`), `docs/profiles.md`, `README.md`
- Test: `ProfileSettingsSchema`, `ConfigurationMessageSchema`, `TurnConfigurationSchema`, `AgentProfileSchema`, `readConfiguration`, `unpackConfiguration` (`packages/core/test/database/configuration-content/`), `describeSettings`

**Interfaces:**

- Produces: `ProfileSettingsSchema` and `AgentSettingsSchema` without `provider` nor `model`. `Provider` and `FullModelNameSchema` disappear. `ROOT_FILE_VERSION = 2`.

- [ ] **Step 1: Write the failing tests of `readConfiguration`.** The exact errors:

| Repository                     | Error, and who it concerns                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `version: 1`                   | every agent: `` `shepod.yaml` is in version 1: move `provider` and `model` to the variables of each agent, then write `version: 2` `` |
| another version, or none       | every agent: `` `version` must be 2 ``, or `` `version` is missing ``, as today's messages                                            |
| `provider` in a `profile.yaml` | the agents of this profile: `` `profiles/developer/profile.yaml`: `provider` is now the variable `SHEPOD_PROVIDER` of the agent ``    |
| `model` in a `profile.yaml`    | the same with `` `model` `` and `SHEPOD_MODEL`                                                                                        |

The version is read before the rest: a file of version 1 with an unknown setting still gives the first message. The test of `examples/agents-config/` passes on version 2.

- [ ] **Step 2: Write the failing test of the stored version:** `unpackConfiguration` of a version packed with `provider` and `model` in its settings gives `undefined`, as does one packed before this plan. `ConfigurationService.check` with this store and a repository that does not answer: `resolve()` gives `The configuration repository has not been read yet.`
- [ ] **Step 3: Run them, see them fail, implement, see them pass.** If the stored version is already refused by the strict schema once the settings are gone, say so in the report: the test then only pins it.
- [ ] **Step 4: Move the examples and the documentation to version 2.** `docs/profiles.md`: no more `provider` nor `model`; "The model" says that it comes from `SHEPOD_MODEL`, that the message bar can choose another one, and which sub-agent models are refused. A section "From version 1" gives the two steps.
- [ ] **Step 5: Run `pnpm check`, then commit** — `feat: move the provider and the model out of the profiles, in version 2 of the repository`

---

### Task 5: Sub-agents as fields, checked against the provider

**Files:**

- Create: `packages/agent/src/drivers/claude-subagents.ts`
- Modify: `packages/common/src/agent-protocol/profile.ts`, `packages/core/src/configuration/{subagent,read-configuration,repository-configuration,configuration.service}.ts`, `packages/core/src/agents/{agent-turns,configuration-sender}.ts`, `packages/core/src/api/agents.controller.ts`, `packages/agent/src/profile/profile-store.ts`, `packages/agent/src/main.ts`, `packages/agent/package.json` (`yaml: catalog:`)
- Test: `packages/agent/test/drivers/claude-subagents/subagentFiles.test.ts`, `packages/agent/test/profile/profile-store/{install,prepare}.test.ts`, `packages/core/test/configuration/subagent/readSubagent.test.ts`, `packages/core/test/agents/agent-turns/configurationOf.test.ts`, `packages/core/test/agents/configuration-sender/prepare.test.ts`, `packages/core/test/app/get-api-agents.test.ts`

**Interfaces:**

- Consumes: `isModelOfAnother` (Task 1), the last provider announced (Task 3).
- Produces:
  - `SubagentSchema` in `common`: today's strict fields of `core/src/configuration/subagent.ts` (`name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `maxTurns`, `skills`) and `instructions`, the text after the header, of at most `PROFILE_BYTES_MAX` characters.
  - `TurnConfigurationSchema` and `ConfigurationMessageSchema` gain `subagents: Subagent[]`, at most `PROFILE_FILES_MAX`; `files` holds the skills only. The core keeps the whole sub-agents in `AgentContentSchema`; `profileOf()` still gives the front end their name and description only.
  - `subagentFiles(subagents: Subagent[]): ProfileFile[]`: the Markdown files of Claude Code, `agents/<name>.md`, written with `stringify(settings, { lineWidth: 0 })` as the core does today.
  - `ProfileStore` receives this function: `new ProfileStore(home, subagentFiles)`. The Codex driver will give its own. It is called in `prepare()`, never before: an error there fails the turn, while one in `install()` would close the connection, which would open again without end.

- [ ] **Step 1: Write the failing tests:**
  - `readSubagent` gives the fields and the instructions, and still refuses a setting that holds `---`, before any agent does;
  - `subagentFiles` gives, for a sub-agent with every field, the same bytes as the core wrote before: keep one document of today's test as the expected value. A description with a colon, a quote or a line break is read back identical with `yaml`; one with `---` throws;
  - `prepare` writes these files, and puts back one that a turn changed;
  - `ConfigurationSender.prepare`: a changed sub-agent alone gives another `id` and a new message.
- [ ] **Step 2: Run them, see them fail, implement, see them pass.**
- [ ] **Step 3: Write the failing tests of the provider,** in `AgentTurns.configurationOf`:
  - a sub-agent with `model: gpt-5.5` on a `claude-code` agent: refused, ``The sub-agent `code-reviewer` uses the model `gpt-5.5`, which claude-code does not have.``;
  - `opus`, and no model: accepted;
  - an agent that never connected: accepted, since its provider is not known;
  - `GET /api/agents` shows the same words as `configurationError`: the controller asks `AgentTurns`, no longer the configuration.
- [ ] **Step 4: Run them, see them fail, implement, see them pass.** `subagentFiles` also throws for such a model: the agent checks again what the core checked.
- [ ] **Step 5: Run `pnpm check` and `check:read-only`,** whose routes include a sub-agent: exit code 0. Then commit — `feat: send the sub-agents as fields, and refuse a model of another provider`

---

### Task 6: Front end

**Files:**

- Modify: `packages/front/src/lib/{model-choice,agent-label,conversations}.ts`, `packages/front/src/lib/components/{AgentCard,ConversationPanel}.svelte`, `packages/front/src/routes/(app)/+page.svelte`, `packages/common/src/front-api/models.ts`, `docs/interface.md`
- Test: `packages/front/test/model-choice/{modelOptions,selectedModel,requestedModel}.test.ts`, `packages/front/test/agent-label/{agentProblem,providerLabel}.test.ts`, `packages/front/test/conversations/{startConversation,sendMessage}.test.ts`

**Interfaces:**

- Consumes: `AgentSummary.provider`, `.model`, `.models` (Task 3).
- Produces:
  - `DEFAULT_MODEL = ""` in place of `PROFILE_MODEL`.
  - `modelOptions(agent: Pick<AgentSummary, "model" | "models"> | undefined): ModelOption[]`: first `<default> (default)`, then the other models of the agent; none when the agent has no default model.
  - `selectedModel(picked, recorded, agent)` and `requestedModel(selected: string): string | undefined`.
  - `providerLabel(provider: AgentProviderValue): string`: "Claude Code" or "Codex".
  - `SELECTABLE_MODELS`, `SelectableModelSchema` and `SelectableModel` disappear.

- [ ] **Step 1: Write the failing tests:** the first choice is `claude-opus-5-6 (default)`, and this model is not listed twice; the choices are those of the agent only; a recorded model that the agent no longer offers selects the default; an agent without a repository has the same choices; a 409 `model_not_offered` shows the core's words, and the text stays in the message bar; `agentProblem` says `This agent is not ready, to correct: <items>.`, no longer "it misses".
- [ ] **Step 2: Run them, see them fail, implement, see them pass.** The card shows `Claude Code · claude-opus-5-6` where it shows the model today, and nothing for an agent that never connected.
- [ ] **Step 3: See it in a browser,** in both themes, at 375 and 1280 pixels, with a real core and an agent: the card, the selector with and without a repository, an agent without `SHEPOD_PROVIDER`, a version 4 agent that needs updating. The core and the agent run on ports of their own, never on 8080, 8081 nor 18080 to 18082.
- [ ] **Step 4: Run `pnpm check`, then commit** — `feat: show the provider of each agent, and offer its own models`

---

### Task 7: JSON Schemas

**Files:**

- Create: `packages/core/src/configuration/json-schemas.ts`, `packages/core/scripts/write-schemas.ts`, `schemas/shepod.v2.schema.json`, `schemas/profile.v2.schema.json`
- Modify: `packages/core/src/configuration/read-configuration.ts` (exports its two schemas of `shepod.yaml`), `packages/core/package.json` (script `schemas`), `packages/core/tsconfig.json` (`include` gains `scripts`), `examples/agents-config/` (first line of the three YAML files), `docs/profiles.md`
- Test: `packages/core/test/configuration/json-schemas/{rootFileJsonSchema,profileJsonSchema}.test.ts`

**Interfaces:**

- Produces: `rootFileJsonSchema(): object` and `profileJsonSchema(): object`, made with `z.toJSONSchema(schema, { io: "input" })`, so that a setting with a default stays optional. The first one puts `AgentEntrySchema` under `agents`, which the core itself checks one entry at a time.

- [ ] **Step 1: Write the failing tests:** each schema equals the parsed content of its committed file, and the failure says to run `pnpm --filter @jbwittner/shepod-core schemas`; `version` allows only `2`; `profile` is required in an entry, `skills` is not; `effort` lists its five values; an unknown setting is refused (`additionalProperties: false`); `permissions` is not required.
- [ ] **Step 2: Run them, see them fail, implement, write the two files with the script, see them pass.** Run `pnpm format` after the script.
- [ ] **Step 3: Name the schema** in the first line of each example, with the address of the design: `# yaml-language-server: $schema=https://raw.githubusercontent.com/jbwittner/shepod/main/schemas/shepod.v2.schema.json`. `docs/profiles.md` says what the editor sees, and that the core remains the only judge.
- [ ] **Step 4: Run `pnpm check`, then commit** — `feat: describe the settings of the repository to the editors with JSON Schemas`

---

### Task 8: Whole path, and the rest of the documentation

**Files:**

- Modify: `AGENTS.md`, `docs/{installation,architecture,development}.md`, `README.md`, `deploy/compose/init-secrets.sh` (its messages, if one is now wrong), `docs/specs/2026-12-22-agent-provider-design.md` (step 2 done)

- [ ] **Step 1: Document the update,** in `docs/installation.md`: the core first; then, for each agent, `SHEPOD_PROVIDER=claude-code` and `SHEPOD_MODEL`; then the repository to version 2. Say what shows meanwhile: "needs updating", "not ready", and the error of version 1. The example of a second agent gains both variables.
- [ ] **Step 2: Update `AGENTS.md`:** the provider and the model come from the agent's variables, the credentials' checks, the sub-agents written by each driver, the JSON Schemas and the command that writes them.
- [ ] **Step 3: Run the whole path** with the images built from this branch, a throwaway Compose project and a fake API, never the owner's `shepod` project:

| Case                                           | Expected                                                                         |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| both variables, no repository, no choice       | the fake API receives the model of `SHEPOD_MODEL`                                |
| another model chosen in the message bar        | the fake API receives it, without a restart                                      |
| no `SHEPOD_PROVIDER`                           | `/livez` 200, `/readyz` 503, the front end names the variable                    |
| an `auth.json` put in `~/.codex`, then removed | not ready, then ready again without a restart, in `/readyz` and in the front end |
| the image of `main` before this plan as agent  | connected, "needs updating", takes no message, no error in a loop                |
| a repository in version 1, then in version 2   | refused with what to do, then used within a minute                               |

- [ ] **Step 4: Run `pnpm check`, `check:questions` and `check:read-only`,** then commit — `docs: explain the provider of an agent, and how to update to it`
