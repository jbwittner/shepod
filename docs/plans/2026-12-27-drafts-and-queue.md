# Drafts that are not lost, and queued messages that can be cancelled: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** no text being written is lost, and a message that has not started can be removed, edited, or cancelled by "Stop the turn".

**Architecture:** drafts live in the browser's `localStorage`, one entry each, kept by a `DraftKeeper` that the message input owns. A cancelled message is a turn in the new state `cancelled`, with the event `turn_cancelled`; every cancel is a piece of the conversation's chain of writes. The agent protocol does not change.

**Tech stack:** Svelte 5 (runes), TypeScript, zod, NestJS, TypeORM and Postgres 18, Vitest, Testcontainers.

**Spec:** [2026-12-27-drafts-and-queue-design.md](../specs/2026-12-27-drafts-and-queue-design.md), approved by the owner on December 27, 2026. Read both.

## Global constraints

- The rules of `AGENTS.md`: a failing test first, one test file per method, one `return`, `/** … */` comments of two lines at most, no magic value, no complicated ternary, everything in English.
- The front end imports nothing but `@jbwittner/shepod-common`: it has no zod of its own, so a stored value is checked by hand.
- Values: save 300 ms after the last change; drafts of 30 days and 50 entries at most; keys `shepod.draft.<conversation id>` and `shepod.draft.new` (`localStorage`), `shepod.return-path` (`sessionStorage`).
- `PROTOCOL_VERSION` stays as it is. The migration takes the next free number at the time of the merge: 6 here, after the quotas.
- `pnpm check` passes before each commit that ends a task (it needs Docker). One pull request per part, to `main`, opened only when the owner asks.

## What the plan settles, which the design left open

1. **A stop cancels in the chain of writes, not in the transaction of `requestStop`.** That transaction runs beside the chain, so that a stop is answered at once; events numbered there would be published out of order, and the page drops an event older than the last one it has. The limit: a core killed between the two starts the waiting messages.
2. **A stop cancels the newest message first.** The page puts each text before what is written: the oldest ends up first.
3. **A cancelled turn stays in the view of the page, and is not drawn.** `isTurnChanged` compares turns by position.
4. **The refusal of an ended session says "Your session has ended. Sign in again.",** not "Your message is kept": this would be false in a browser that refuses to store.
5. **"Edit" is hidden while a question is open:** the bar would send the text as an answer. "Remove" stays.
6. **The text of "Edit" comes back at the first of two facts,** the 204 or the event, and once: either may be lost.
7. **Signing out clears the drafts after the page has left:** the input saves its text when it leaves the screen.

## Review focus

1. The only message of a conversation is cancelled: the page says "No message is left in this conversation.", not "Loading the conversation…" for ever (task 7).
2. A message is taken back while another one is being sent: its text waits for the answer, and is not cleared with it (task 7).
3. A text typed less than 300 ms before "Sign out" does not come back to the storage (task 4).
4. A message is cancelled while its agent is away: its 15-minute wait ends with it, and fails nothing later (task 6).
5. The page is left while a message is being sent: a sent text is not kept as a draft, but one written since then is (task 1).

## Part 1: drafts in the browser (front only)

### Task 1: the stored drafts

**Files:** create `packages/front/src/lib/draft-store.ts` and `draft-keeper.ts`; tests in `packages/front/test/draft-store/` and `test/draft-keeper/`; add `FakeStorage` to `packages/front/test/helpers.ts`.

**Produces:**

```ts
// draft-store.ts
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
export type DraftContent = { text: string; model?: string; agent?: string };
export type StoredDraft = DraftContent & { savedAt: number };
export const NEW_CONVERSATION_DRAFT = "new";
export function draftKey(id: string): string;
export function parseDraft(saved: string | null): StoredDraft | undefined;
export function readDraft(storage: DraftStorage, id: string): StoredDraft | undefined;
export function saveDraft(
  storage: DraftStorage,
  id: string,
  content: DraftContent,
  now: number,
): boolean;
export function clearDraft(storage: DraftStorage, id: string): void;
export function clearEveryDraft(storage: DraftStorage): void;
export function pruneDrafts(storage: DraftStorage, now: number): void;

// draft-keeper.ts
export type DraftKeeperOptions = {
  id: string;
  storage: DraftStorage;
  /** Another tab changed the draft that this one shows unchanged. */
  onFollow: (text: string) => void;
  /** Whether the last save was refused. */
  onRefusal: (isRefused: boolean) => void;
};
export class DraftKeeper {
  constructor(options: DraftKeeperOptions);
  open(): StoredDraft | undefined;
  write(content: DraftContent): void; // saves 300 ms after the last call
  flush(): void; // saves now, and only what is not saved yet
  settleSent(text: string): void; // forgets the draft, unless another text was saved since
  follow(event: Pick<StorageEvent, "key" | "newValue">): void;
}
```

- [ ] **Step 1: write the failing tests.** `FakeStorage` is a `Map` with `isRefusing` and `maxEntries` to make `setItem` throw. One file per method:
  - `parseDraft`: `null`, `"{"`, `"[]"`, `{"text":1,"savedAt":1}` and a `model` that is a number give `undefined`; an unknown extra field is ignored.
  - `readDraft`: the saved draft; `undefined` when `getItem` throws.
  - `saveDraft`: writes under `shepod.draft.<id>` and answers true; an empty text removes the entry and answers true; a full storage loses its oldest draft, by `savedAt`, then the save succeeds; one that still refuses answers false; no other key (`shepod.theme`) is ever removed.
  - `clearDraft`, `clearEveryDraft`: only the drafts go; a storage that throws is ignored.
  - `pruneDrafts`: a draft of 30 days and 1 ms goes, one of 30 days stays; of 52 drafts, the 2 oldest go; a damaged entry goes.
  - `DraftKeeper`, with fake timers: `write` twice in 300 ms saves once, the last text; a refused save calls `onRefusal(true)`, the next good one `onRefusal(false)`. `flush` saves at once, and writes nothing when the text is already saved.
  - `settleSent("One")` removes the entry that holds `"One"`, and cancels the save that waits; it keeps an entry that holds `"Two"` (review focus 5).
  - `follow`: a tab whose text is the last one saved takes the new text, or `""` for a removal; one that typed since keeps its own; another key is ignored; `key: null` (a cleared storage) counts as a removal.
- [ ] **Step 2: see them fail.** `pnpm --filter @jbwittner/shepod-front exec vitest run test/draft-store test/draft-keeper` → the modules are missing.
- [ ] **Step 3: implement both files.** `saveDraft` tries, removes the oldest drafts one at a time while `setItem` throws and a draft other than this one is left, then answers false. `known`, in the keeper, is the last text read, saved or followed.
- [ ] **Step 4: see them pass,** then `pnpm check`.
- [ ] **Step 5: commit:** `feat: keep the messages being written in the browser`.

### Task 2: the drafts on the pages

**Files:** modify `packages/front/src/lib/components/MessageInput.svelte`, `ConversationPanel.svelte`, `src/lib/new-conversation.ts`, `src/routes/(app)/+page.svelte`, `src/routes/(app)/+layout.svelte`, `docs/interface.md`; tests in `test/new-conversation/`.

**Consumes:** task 1. **Produces:** `MessageInput` props `draftId: string` and `draftChoice: { model?: string; agent?: string }`; `NewConversationOptions.savedChoice: AgentChoice | undefined`.

- [ ] **Step 1: write the failing tests** of `NewConversation`:
  - `chooseFirst`: takes the saved agent, with its saved model, when it is listed, before the first available one; takes the first available one, without the saved model, when it is not listed; chooses nothing while the agents are undefined.
  - the constructor, in `chooseFirst.test.ts`: the agent of the address wins; the saved model is kept only when the saved agent is the same one.
- [ ] **Step 2: see them fail,** then implement in `new-conversation.ts` until they pass.
- [ ] **Step 3: wire `MessageInput`.** It creates a `DraftKeeper` on `localStorage`, starts from `open()?.text`, calls `write` when the text or `draftChoice` changes, `flush` in `onDestroy`, on `pagehide` and on `visibilitychange` when hidden, and `follow` on the window's `storage` event, except while a message is being sent. After `onsend`, a success calls `settleSent(submitted.text)`, even once the component is gone. While saves are refused and the text is not empty, it shows under the input, as a `role="status"`: "This browser does not keep drafts: this text is lost if you leave the page."
- [ ] **Step 4: wire the pages.** The panel passes its `id`, starts `pickedModel` from `readDraft(localStorage, id)?.model`, and calls `clearDraft` once `shown.isNotFound`, after the input has left (`tick`). The new conversation passes `NEW_CONVERSATION_DRAFT` and its saved choice. The layout calls `pruneDrafts(localStorage, Date.now())` in `onMount`.
- [ ] **Step 5: try it for real** (`pnpm dev`, a browser): a text survives a change of conversation, a reload and a closed tab; the new conversation finds its agent and its model again; a sent message leaves no `shepod.draft.*` entry, a first message included, which changes page while it is sent; two tabs on one conversation follow each other.
- [ ] **Step 6:** in `docs/interface.md`, say where the drafts are, that anyone who uses this browser profile can read them, and that signing out removes them. `pnpm format`, `pnpm check`, commit: `feat: find a message being written again after a reload`.

## Part 2: the session (front only)

### Task 3: back to the page that was left

**Files:** create `packages/front/src/lib/return-path.ts`; modify `src/routes/+layout.ts`, `src/routes/login/+page.svelte`, `src/lib/conversations.ts`; tests in `test/return-path/` and `test/conversations/`.

**Produces:**

```ts
export function keepReturnPath(storage: Pick<Storage, "setItem">, pathname: string): void;
/** The id of the conversation to go back to, read once; undefined for the home page. */
export function takeReturnConversation(
  storage: Pick<Storage, "getItem" | "removeItem">,
): string | undefined;
export function forgetReturnPath(storage: Pick<Storage, "removeItem">): void;
```

- [ ] **Step 1: write the failing tests.** `takeReturnConversation`: `/conversations/7c9e6679-7425-40de-944b-e07fc1f90ae7` gives the id, then `undefined` the second time; `/`, `/configuration`, `//evil.example`, `https://evil.example/conversations/<uuid>`, `/conversations/not-a-uuid` and `/conversations/<uuid>/x` give `undefined`; a storage that throws gives `undefined`. `keepReturnPath` and `forgetReturnPath` ignore a storage that throws. `sendMessage`, `startConversation` and `answerQuestion`: a 401 gives "Your session has ended. Sign in again."
- [ ] **Step 2: see them fail,** implement, see them pass.
- [ ] **Step 3: wire.** The root `load` keeps `url.pathname` before it redirects to `FrontPath.login`; the sign-in goes to `resolve("/(app)/conversations/[id]", { id })` when an id is taken, to `/` otherwise.
- [ ] **Step 4: check whether an expired session passes through this redirect.** `leave()` goes to `/login` itself, so that `load` never sees the page that was left: keep `page.url.pathname` there too. Try it: delete the session's cookie on a conversation, wait for the poll, sign in, and be back on it with the text.
- [ ] **Step 5:** `pnpm check`, commit: `feat: go back to the conversation after signing in again`.

### Task 4: nothing left after "Sign out"

**Files:** create `packages/front/src/lib/sign-out.ts`; modify `AccountControls.svelte`; test `test/sign-out/leaveBrowserClean.test.ts`.

**Produces:** `leaveBrowserClean(options: { leave: () => Promise<void>; drafts: DraftStorage; session: Pick<Storage, "removeItem"> }): Promise<void>`.

- [ ] **Step 1: write the failing test.** `leave` saves a draft while it runs, as an input that leaves the screen does: no draft is left afterwards, nor the return path, and `shepod.theme` is still there (review focus 3). A `leave` that rejects still clears both, and rejects.
- [ ] **Step 2: see it fail,** implement with `try`/`finally`, call it from `AccountControls` once `signOut` answered true, see it pass.
- [ ] **Step 3:** complete `docs/interface.md` ("Sign in"), `pnpm check`, commit: `feat: remove the drafts of this browser on sign-out`.

## Part 3: cancel one message

### Task 5: the contract and the store

**Files:** modify `packages/common/src/front-api/conversations.ts`, `paths.ts`, `src/index.ts`; `packages/core/src/database/entities.ts`, `database-options.ts`, `typeorm-conversation-store.ts`, `packages/core/src/conversations/conversation-store.ts`; `InMemoryConversationStore` in `packages/core/test/helpers.ts`. Create `packages/core/src/database/migrations/6-add-cancelled-turns.ts`. Tests beside those of the same names.

**Produces:**

```ts
// common
ConversationEventKind.turnCancelled = "turn_cancelled"; // variant { stopOf?: uuid }
ApiErrorCode.turnNotWaiting = "turn_not_waiting";
export const CancelTurnRequestSchema; // strict { turnId: uuid }, and its type CancelTurnRequest
ConversationPath.cancel(id: string): string; // /api/conversations/<id>/cancel
// core, ConversationStore
abstract cancelQueued(conversationId: string, turnId: string): Promise<ConversationEvent | undefined>;
```

- [ ] **Step 1: write the failing tests.**
  - `CancelTurnRequestSchema`: a UUID passes; no id, another text and an extra field are refused. `ConversationEventSchema`: `turn_cancelled` with and without `stopOf`, a `stopOf` that is no UUID is refused. `paths/cancel`.
  - `cancelQueued`, on a real Postgres: the waiting turn is `cancelled` and its event has the next number, without a gap; a turn that runs, ended, is cancelled already, or belongs to another conversation gives `undefined` and stores nothing; `startNextTurn` then starts the message after it; a turn put back by `requeue` can be cancelled; an unconnected store rejects with `StoreUnavailableError`.
  - `open`: a conversation whose only unfinished turn was cancelled is not given to the listeners.
  - `AddCancelledTurns.up`: an existing turn stays, and `cancelled` is accepted. `down`: a cancelled turn becomes `stopped`, its event becomes `{"kind":"turn_stopped"}`, and `cancelled` is refused.
- [ ] **Step 2: see them fail.** `pnpm --filter @jbwittner/shepod-core exec vitest run test/database`.
- [ ] **Step 3: implement.** Migration `AddCancelledTurns1798416000000`: drop `turns_state_check`, add it with `'cancelled'`; the `@Check` of `entities.ts` says the same. `cancelQueued` locks the conversation, reads the turn with `state: TurnState.queued`, then uses `changeTurn`. The tests of migrations 1 to 5 undo one migration more.
- [ ] **Step 4: see them pass,** `pnpm check`, commit: `feat: record a message cancelled before it starts`.

### Task 6: the service and the route

**Files:** modify `packages/core/src/conversations/conversations.service.ts`, `src/api/conversations.controller.ts`, `docs/api.md`; tests `test/conversations/conversations-service/cancel.test.ts`, `test/app/post-api-conversation-cancel.test.ts`.

**Produces:** `ConversationsService.cancel(id: string, turnId: string): Promise<void>`; `POST /api/conversations/<id>/cancel` → 204, 400, 404, 409 `turn_not_waiting`, 503.

- [ ] **Step 1: write the failing tests** of `cancel`:
  - a message that waits behind a running turn never reaches the gateway, and its event is published once;
  - one asked while `startNextTurn` is held (as in `stop.test.ts`): `TurnRefusedError` with `turn_not_waiting`, and the turn goes on;
  - a second cancel: the same refusal. An unknown conversation: `UnknownConversationError`. An idle conversation: `turn_not_waiting`;
  - the only message, while its agent is away: after 15 more minutes, no `turn_failed` is stored (review focus 4);
  - with two messages waiting for an agent that is away, the second one still starts when it is back;
  - `store.failure = "before"`: rejects with `StoreUnavailableError`, and the message still starts later;
  - a cancel after `close()`: stored while the store is open.
- [ ] **Step 2: see them fail,** then implement. The cancel is one `#enqueue`d piece: `cancelQueued`, not tried again, since the user is told at once; `#publish`; then `#askForNextTurn`, which ends a wait that has no message left. A failure that may be stored calls `#abandonTurns`, as in `#storeMessage`. The refusal is `{ code: turnNotWaiting, message: "This message has started: stop the turn instead." }`. Without a work in memory, nothing waits: `find` tells an unknown conversation from a 409.
- [ ] **Step 3: the route,** test first: 204 with ids in upper case, 400 for a wrong body or id, 401 without a session, 404, 409 with the code, 503 while the store is down.
- [ ] **Step 4:** add the route to `docs/api.md`, `pnpm check`, commit: `feat: cancel a message that waits`.

### Task 7: "Edit" and "Remove"

**Files:** modify `packages/front/src/lib/conversation-view.ts`, `conversations.ts`, `open-conversation.ts`, `message-draft.ts`, `components/TurnView.svelte`, `ConversationPanel.svelte`, `MessageInput.svelte`, `docs/interface.md`; tests beside those of the same names.

**Produces:**

```ts
TurnState.cancelled = "cancelled";
export function shownTurns(view: ConversationView): TurnView[]; // without the cancelled ones
export function cancelMessage(id: string, turnId: string, fetcher: Fetcher): Promise<SendResult<undefined>>;
export type Draft = { text: string; isSending: boolean; refusal: string | undefined; takenBack: string };
export function putBack(draft: Draft, text: string): Draft;
// OpenConversation
cancel(turnId: string): Promise<void>;
edit(turnId: string): Promise<void>;
// OpenConversationOptions.onTakenBack: (text: string) => void
// ConversationPage.cancelRefusal: string | undefined
```

- [ ] **Step 1: write the failing tests.**
  - `applyEvent`: `turn_cancelled` makes a waiting turn `cancelled`, and leaves the others the same objects. `shownTurns` leaves it out. `announcementOf`: a turn that runs is still announced when a later one was cancelled.
  - `putBack`: `"Old"` before `"New"` gives `"Old\n\nNew"`; into an empty draft, `"Old"`; while sending, the text shown does not change, then `settleDraft` gives `"Old"` after a success, and `"Old\n\nNew"` with the refusal after a failure (review focus 2).
  - `cancelMessage`: 204; 409 gives the core's words; 404 gives "The core no longer knows this conversation."; 401 gives "Your session has ended. Sign in again."; anything else, a network error included, gives "The core could not cancel this message. Try again in a moment."
  - `OpenConversation.edit`: the text comes back once, whether the 204 or the event comes first, and when the event comes but the answer is lost; a 409 for a turn that started brings nothing back and shows the refusal. `cancel`: never gives a text back; a 409 for a turn that the view shows cancelled shows nothing; asked twice, it posts once.
- [ ] **Step 2: see them fail,** implement, see them pass. `updateTurn` uses `endTurn`. `OpenConversation` handles the event in `receive`, not at the next frame, which a hidden tab does not draw, and only for a number after `folded.lastNumber`: a reconnection replays everything.
- [ ] **Step 3: the components.** A turn in the state `waiting` has two text buttons under its message, "Edit" and "Remove", with `aria-label`s that name the message by its first 40 characters; "Edit" is absent while a question is open. "waiting for the current turn" stays as it is. The panel draws `shownTurns(view)`; when the view has turns but shows none, it says "No message is left in this conversation." (review focus 1). The focus goes to the input after "Edit", to the messages after "Remove". `MessageInput` exports `takeBack(text: string): void`, which the panel calls from `onTakenBack`.
- [ ] **Step 4: try it for real:** two messages sent during a turn; edit one, remove the other; the same from two tabs; one sent while the agent is stopped.
- [ ] **Step 5:** `docs/interface.md`, `pnpm format`, `pnpm check`, commit: `feat: edit or remove a message that waits`.

## Part 4: "Stop the turn" cancels the queue

### Task 8: the stop

**Files:** modify `conversation-store.ts`, `typeorm-conversation-store.ts`, `conversations.service.ts` and `test/helpers.ts` (core); `open-conversation.ts` (front); `docs/interface.md`, `docs/api.md`; tests `cancelWaiting.test.ts` (store), `stop.test.ts` (service, front).

**Produces:** `ConversationStore.cancelWaiting(conversationId: string, stopOf: string): Promise<ConversationEvent[]>`, the newest message first.

- [ ] **Step 1: write the failing tests.**
  - Store: three waiting messages give three events, from the newest to the oldest, each with `stopOf`, numbered without a gap; the running turn does not change; none waiting gives `[]`.
  - Service: a stop with two waiting messages, then the agent's `stopped`: `gateway.given` stays at one. This replaces "asks the agent to stop the running turn, and starts the waiting one once it did". A message sent after the stop does start. A stop after the final event, or for a turn that completed, cancels nothing: the existing tests stay green. A stop of a turn that is starting cancels those behind it. While the database is down, `stop` still resolves at once, and the messages are cancelled when it is back within 30 seconds.
  - Front: after `stop(FIRST_TURN)`, two events with `stopOf: FIRST_TURN` give both texts back, the oldest first in the input; a tab that did not ask gets none; a replay gives nothing back twice.
- [ ] **Step 2: see them fail,** then implement. In `stop()`, the piece that cancels is enqueued before `gateway.stop`, so that it runs before the end of the turn is stored; it goes through `#writeWithRetries`, publishes each event, and calls `#abandonTurns` when it fails for good. For a turn that is starting, `#sendTurn` enqueues it where it applies `stopsWhileStarting`. The response does not wait for it.
- [ ] **Step 3: try it for real:** three messages, "Stop the turn": the agent stops, and the two others are back in the input, in order.
- [ ] **Step 4:** the docs, `pnpm check`, commit: `feat: leave the agent stopped when a turn is stopped`.

## At the end

- [ ] Read the whole diff against the spec, and `docs/interface.md` against the screen.
- [ ] Note in the designs of conversation deletion and attachments what became real: `clearDraft`, `DraftContent`, `cancelled`.
