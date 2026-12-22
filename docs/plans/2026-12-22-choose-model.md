# Choosing the model of a conversation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** choose, in the message bar, another model than the profile's.

**Architecture:** the front sends an optional `model` with each message; the core stores it on the turn and the conversation, and puts it in the turn's configuration. The agent and the protocol do not change.

**Tech Stack:** zod, NestJS, TypeORM and Postgres, SvelteKit.

**Spec:** [2026-12-22-choose-model-design.md](../specs/2026-12-22-choose-model-design.md)

## Global Constraints

- Every rule of `AGENTS.md`, a failing test first.
- `PROTOCOL_VERSION` and `TurnStart` stay as they are.
- Without a chosen model, the configuration sent is the same as before.

## Review Focus

- Back to the profile after another model: the stored choice is erased (Task 2).
- Two conversations of one agent with different models at the same time: each turn gets its own (Task 2).
- A recorded model that left the list, or that became the profile's: the selector is never blank (Task 3).
- A list refreshed while a choice is not sent yet: the choice stays (Task 3).
- No configuration repository: refused, not ignored (Task 2).

## Task 1: contract (`common`)

- [ ] `src/front-api/models.ts`: `SELECTABLE_MODELS`, `SelectableModelSchema`, `type SelectableModel`; each is a full model name.
- [ ] `NewConversationRequestSchema` and `NewTurnRequestSchema`: `model: SelectableModelSchema.optional()`.
- [ ] `ConversationSchema`: `model: ModelNameSchema.optional()`, looser on purpose.

## Task 2: core

- [ ] Migration `3-add-models.ts`: `turns.model` and `conversations.model`, nullable text.
- [ ] Store: `NewConversation.model?`, `addTurn(conversationId, turnId, text, model?)`, `StartedTurn.model?`; both columns written with the message.
- [ ] Service: `create(agent, text, model?)`, `addTurn(id, text, model?)`; a copy of the configuration with the chosen model; 409 `agent_not_configured` without a repository.
- [ ] Controller: passes `model` on both routes.

## Task 3: front

- [ ] `src/lib/model-choice.ts`: `modelOptions(profileModel)`, `selectedModel(picked, stored, profileModel)`, `requestedModel(selected)`.
- [ ] `startConversation` and `sendMessage` take an optional model.
- [ ] `MessageInput.svelte` shows the selector; both pages hold the choice.

## Task 4: documentation and check

- [ ] `docs/api.md`, `docs/profiles.md`; `pnpm format`, `pnpm check`; the real page in a browser.
