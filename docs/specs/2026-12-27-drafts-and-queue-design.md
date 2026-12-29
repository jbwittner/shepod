# Drafts that are not lost, and queued messages that can be cancelled

December 27, 2026 · design · approved by the owner on the same day, with every recommended option of its last section. Points marked _(my call)_ are the builder's.

## Intent

A text being written lives in the message input only (`MessageInput.svelte`): another conversation, a reload or an expired session erases it. A message sent while a turn runs waits in the queue, where nothing can take it back: `ConversationsService.stop` does nothing for a turn that waits, and the message starts as soon as the turn before it ends, a stopped one included. The user wants to lose no text, and to take back a message that has not started.

## Goals

- **A draft per conversation, and one for the new conversation** with its agent and its model, kept through a change of page, a reload, a closed tab and an expired session.
- After signing in again, the user is back on the page that they left, with the text in the input.
- **A message that waits can be removed, or taken back into the input to be changed,** until the moment it starts.
- "Stop the turn" leaves the agent stopped (decision 1).
- The agent never hears of a message that was cancelled.

## Non-goals

- Steering a running turn, by sending text into it: a separate feature.
- Drafts that follow the user to another browser or device (decision 3).
- Changing a waiting message in place, or the order of the queue.
- Putting back a message that was removed, or the messages that a failed turn fails with it, as today.

## Anti-goals

- A draft that looks saved when it is not.
- A message shown as cancelled that the agent received all the same.
- A draft left for the next person after "Sign out".
- A text of the user in a log, or in the address of a page.

## Approaches

**Where the drafts live.**

| Approach                                       | For                                                                                   | Against                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **The browser's `localStorage`** (recommended) | saved without the core, so an expired session or a restart loses nothing; no contract | one browser only; the text is readable on this computer                                                                               |
| A table in the core, written while typing      | follows the user everywhere                                                           | cannot save once the session has expired, which is the case to solve; a request per pause in typing; two devices overwrite each other |
| The memory of the page                         | a few lines                                                                           | lost on a reload, a closed tab or a sign-in                                                                                           |

**How a cancelled message is recorded.**

| Approach                                                                 | For                                                                 | Against                                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **A turn state `cancelled` and an event `turn_cancelled`** (recommended) | the history says what happened; every tab learns it from the stream | a migration and a new kind of event                                              |
| The existing `stopped` state and `turn_stopped` event                    | no migration, no contract change                                    | "This turn was stopped" for a message that the agent never saw                   |
| Deleting the turn and its message                                        | nothing left to show                                                | the events are numbered without gaps, and a page replays them from the first one |

## Drafts

**What is kept.** One entry of `localStorage` per draft _(my call)_, so that two tabs on two conversations never overwrite each other: `shepod.draft.<conversation id>` and `shepod.draft.new`. An entry holds the text, the model picked on the page if any, the date of the save and, for the new conversation, the chosen agent. Never the refusal of the last send, nor "is being sent".

**When.** 300 ms after the last change _(my call)_, and at once when the input leaves the screen, when the page is hidden (`visibilitychange`, `pagehide`) and before the page goes to the sign-in. An empty text removes the entry. The entry is removed when the core has taken the message, or the answer to a question, which is written in the same input. The saved text is that of the input, even when it is longer than a message may be.

**Back on the page.** The input opens with its draft, and the selector with the saved model. A model or an agent that is no longer offered is dropped, and the text stays. On the new conversation, the agent of the address (`/?agent=<name>`) wins over the saved one, which wins over the first available one _(my call)_.

**A failed send.** As today, the text stays in the input with the reason; it now stays in the storage too. The draft is removed only on the core's acceptance, so a page reloaded during a send shows the text again although the message may have left: the conversation above then shows it _(my call: twice rather than lost)_.

**A session that expires.** Saving does not need the core. Today a refused send says "Copy your message, then sign in again", the workspace's poll sends the page to `/login`, and signing in leads to `/`. With this design:

- the line becomes "Your session has ended. Sign in again.": it does not say that the message is kept, which a browser that refuses to store would make false;
- before going to `/login`, the page keeps its path in `sessionStorage` (`shepod.return-path`) _(my call: not in the address)_; after signing in, the page goes there once, if it is a path of the application, and to `/` otherwise.

**Sign out.** "Sign out" removes every draft and the return path of this browser, once the core has confirmed it _(my call)_. The other tabs of this browser go to the sign-in page at once and save nothing on the way. An expired session removes nothing: this is the case to protect.

**Two tabs.** A tab listens to the `storage` event of its own entry. While its text is the one it last read or saved, it follows the change of the other tab, a removal after a send included; once the user has typed something else in it, it keeps its own text, and the last save wins. A text put back by "Edit" or by a stop counts as typed, until it is sent or erased.

**Drafts that no longer matter.** A draft is removed when the core answers that its conversation does not exist. The list of conversations cannot tell, since it holds the latest 500 only. When the application opens, the drafts older than 30 days are removed, and the oldest ones beyond 50 _(my call)_.

**A storage that refuses.** A damaged entry reads as no draft. When a save fails, the oldest drafts are removed and the save is tried once more; if it fails again, a line under the input says "This browser does not keep drafts: this text is lost if you leave the page." until a save succeeds.

## The queue

```
                              fix the flaky test in registry ▕
                     waiting for the current turn · Edit · Remove
```

**On the screen.** Every message that has not started gets two buttons, also when no turn runs and it waits for its agent to come back:

- **Remove** cancels it.
- **Edit** cancels it and, once the core has confirmed, puts its text back in the input, before what is being written, with a blank line between. Sent again, it goes to the end of the queue.
- A cancelled message leaves the conversation (decision 2); its events stay in the store.

**Stop.** Stopping the running turn also cancels every message that waits at that moment, and their texts go back to the input of the tab that asked, the oldest first (decision 1). A message sent after the stop waits and starts as usual. A stop that arrives after the end of its turn cancels nothing, as it stops nothing today.

**The race with the start.** The cancel is one piece of the conversation's chain of writes in `ConversationsService`, like a message and like the start of a turn, and the store changes the turn only `WHERE state = 'queued'`, in a transaction that locks the conversation as every write does. So either the cancel comes first and the agent never receives the message, or the turn is running and the core answers 409: the page says "This message has started: stop the turn instead", and the text does not go to the input. A turn put back in the queue because its agent never received it (`requeue`) can be cancelled again.

**Several tabs.** They all receive `turn_cancelled` on the stream. A second cancel of the same message gets a 409, which the page does not show for a message that it already knows cancelled. The texts go to the input of the tab that asked only; an idle tab of the same browser gets them through the saved draft.

**A restart of the core.** A cancel is one transaction: the turn and its event. A cancelled turn is not `queued`, so `resume()` never sees it. A cancel asked while the core closes is still stored, so that the next core does not start the message _(my call)_; when the store is closed, the answer is 503 and the message still waits.

## Contract and database

- **Agent protocol: unchanged.** An agent hears of a message only in `turn_start`. Nothing to coordinate with version 11 of `feat/quotas`.
- **Front API:**
  - `POST /api/conversations/<id>/cancel` with `{ turnId }`: 204 once cancelled, 409 with the new code `turn_not_waiting` when it started, ended or was cancelled already, 404 for an unknown conversation.
  - A new event `turn_cancelled`, with an optional `stopOf`: the turn whose stop cancelled it, by which a tab knows the texts to take back.
  - `POST …/stop` keeps its body and its 202.
- **A page loaded before the update** cannot read the new event, and says "Reload it", as for any new kind of event today.
- **Database,** one migration, with the next free number: `turns_state_check` accepts `cancelled`. No new table nor column.
- **Store:** `cancelQueued(conversationId, turnId)` gives the event, or nothing when the turn does not wait; `cancelWaiting(conversationId, stopOf)` cancels those that wait and gives their events. A stop calls it in the chain of writes, apart from `requestStop`, which is answered at once: a core killed between the two starts these messages.

## Errors and security

- The drafts are plain text in the browser's storage: anyone who uses this browser profile can read them, a pasted secret included. Signing out removes them; closing the tab does not. `docs/interface.md` says so.
- The return path is read as a path of this application only (`/` or `/conversations/<uuid>`): never an address, so a value planted in the storage leads nowhere else.
- A cancel that the core cannot store or that does not arrive: "The core could not cancel this message. Try again in a moment.", and the message still waits.
- The cancel route sits behind the session, as the others. No text goes to a log: the core logs the ids and the store's code only, as today.

## Tests

One file per method, in the `test/` folder of each module.

- **front** `draft-store/`: `readDraft`, `saveDraft`, `clearDraft`, `clearEveryDraft`, `pruneDrafts`, with a blocked, a full and a damaged storage. `message-draft/`: `restoreDraft`, `putBack` (text before the one being written), `followStoredDraft` (the two-tab rule).
- **front** `session/`: `keepReturnPath`, `takeReturnPath` (an address, a foreign path, read once). `conversations/cancelMessage`. `conversation-view/applyEvent`: `turn_cancelled` on a waiting turn. `open-conversation/`: `cancel`, `edit`, and `stop` with the texts that come back.
- **common** `ConversationEventSchema` and `CancelTurnRequestSchema`.
- **core** `conversations-service/cancel.test.ts`: a waiting message, one that waits for an offline agent, one that starts meanwhile, twice, unknown conversation, while closing; `stop.test.ts`: the waiting ones are cancelled, a late stop cancels nothing, the next message starts. `typeorm-conversation-store/cancelQueued.test.ts` and `cancelWaiting.test.ts` with Postgres, and the migration. `test/app/post-cancel.test.ts`.

## Delivery

1. **Drafts in the browser** (front only): the store, the input, the new conversation, the line of a storage that refuses.
2. **Session:** the return to the page left, the new line of an expired session, the drafts removed on sign-out (front only).
3. **Cancel one message:** contract, migration, store, service, route, then "Edit" and "Remove".
4. **Stop cancels the queue.**

Each one updates `docs/interface.md`. Nearby work: `feat/resizable-sidebar` adds a `shepod.sidebar-width` entry beside the drafts and changes `(app)/+layout.svelte`, which the second one changes too; the designs of conversation deletion (it must remove the draft), of attachments (a draft holds text only) and of unread state (a cancelled message is no activity) meet this one.

## Decisions of the owner

The owner chose the recommended option of each.

1. **What "Stop the turn" does to the messages that wait.**
   - a. They start at once, as today: pressing Stop leaves the agent at work on the next message.
   - b. **They are cancelled, and their texts go back to the input** (recommended): the agent stops, and nothing is lost.
   - c. They stay, held until the user starts them again: the most control, but a new state to keep through a restart.
2. **A cancelled message in the conversation.**
   - a. **It leaves the screen** (recommended): each "Edit" would otherwise leave a ghost above its corrected version. The event stays in the store, so showing it later is a change of the front end only.
   - b. It stays, greyed, with "cancelled before it started": a complete history, and its text can still be copied from another device.
3. **Where the drafts live.**
   - a. **In this browser** (recommended): works with an expired session, and ships without the core.
   - b. In the core, so that a draft started on one device is found on another: a table, a route, and no saving while signed out.
