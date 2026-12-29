# Manage old conversations: rename, find, delete

December 27, 2026 · design · approved by the owner on the same day, with every recommended option of its last section. The owner had already decided how a deletion behaves: it deletes everything, it is confirmed with what would be lost, and an offline agent receives it when it reconnects. Points marked _(my call)_ are the builder's.

## Intent

Conversations accumulate. Their title is the first line of the first message, for ever. The list holds the 500 latest, and an older one can only be opened by its address. The folder of each one stays on the agent's disk, which fills up. The user wants to give a conversation a useful name, find it again, and get rid of it for good.

## Goals

- Rename a conversation.
- Find it by a few words, however old it is.
- Delete one or several: their history in the core, and their folder and session on the agent.
- Say before a deletion which work would be lost, or that it cannot be checked.
- **A deletion always reaches its agent,** even one that is offline, too old, or restarted in the middle.

## Non-goals

- Archiving: the V1 design rejected it, and nothing found here calls for it.
- Deleting by age without asking, and undoing a deletion.
- Folders, labels or favorites, and showing where in a conversation the searched words are.
- Cleaning what an agent wrote outside of the conversation's folder, such as a clone in its home.

## Anti-goals

- **A dialog that says nothing will be lost** when something could not be read.
- A disk emptied because the core's database is empty or was restored: an agent deletes only what the core names, and never looks for "orphan" folders.
- A repository that runs a command because someone wanted to delete its conversation.
- A deletion that its agent keeps failing, and that nobody sees.

## Approaches

| Approach                                                 | For                                                       | Against                                                                 |
| -------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| **History now, agent through a queue** (recommended)     | works offline; one transaction; the agent's part repeated | the disk is freed later than the screen says                            |
| Mark as deleted, remove the history once the agent did   | one state to follow                                       | the history of an offline agent stays, for ever if the agent is removed |
| At each connection, the agent keeps only what is in core | no queue                                                  | **an empty or restored database would wipe every disk**                 |

## What is stored for a conversation today

| Where                      | What                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core, Postgres             | its row in `conversations`, its `turns`, its `events` with the output of the commands                                                                                    |
| Agent, whatever its driver | `~/sessions/<id>`, which holds what the agent cloned and wrote                                                                                                           |
| Agent, Claude              | the session, which has the conversation's id: `<id>.jsonl` and `<id>/` (sub-agents) in a folder of `~/.claude/projects/` (or `$CLAUDE_CONFIG_DIR`), beside its `memory/` |
| Agent, Codex               | `~/.shepod/codex/<id>.json`, which names the Codex thread; the thread in `~/.codex`, and one more for each sub-agent                                                     |

**What changes from [section 6 of the V1 design](2026-12-18-v1-scope-design.md):** there is no shared clone, no worktree, no `<id>--*` folder and no `agent/<id>` branch, so nothing of them is to delete. The repositories are ordinary clones inside the folder and go with it, so **all** their branches and stashes are checked. Codex has no folder per conversation, but a file and threads.

## What the user sees

**Rename.** A pencil beside the title of the open conversation turns it into a field: Enter saves, Escape cancels.

- One line, 1 to 80 characters (`TITLE_MAX_LENGTH`) once trimmed; an empty name cannot be saved _(my call)_.
- The automatic title does not come back: it is written once, when the conversation is created.
- The conversation keeps its place in the list, which follows the last activity _(my call)_. Another tab shows the new name at its next read of the lists, within 10 seconds.

**Find.** A field above the agents, in the sidebar. The results replace the lists, grouped by agent, folded ones included.

- It searches the titles and the user's own messages, in **every** conversation, and shows the 500 most recent matches.
- A message cancelled before it started, from the [design of the queue](2026-12-27-drafts-and-queue-design.md), is not searched: the screen no longer shows it _(my call)_. Its turn has the state `cancelled` in `turns`, and its events stay.
- Case does not count, accents do _(my call)_: ignoring them needs an extension of Postgres.
- When the list is full, a line below it says "Only the 500 latest are listed. Search to find the others."

**Delete.** "Delete…" beside the pencil opens a dialog, which asks the agent first:

```
Delete "Fix the login page"?

  The agent is working: it will be stopped.
  Work that exists nowhere else:
    shop-api     3 files not committed, 2 commits not pushed, 1 stash
    shop-front   could not be read
    12 files outside of any repository

  The messages, and the whole folder on the agent, are deleted for good,
  with the files that Git ignores. This cannot be undone.

                                            [ Cancel ]  [ Delete ]
```

- Without any finding, the dialog says "No unsaved work found in 2 repositories", and keeps the last paragraph.
- When it cannot, it says why: "Cannot check what would be lost: the agent is offline", too old, or did not answer in time. "Delete" stays available, as decided.
- For an agent removed from the core: "This agent was removed. Its files stay on its disk, unless it comes back."
- "Delete" can be pressed once the check has ended, 20 seconds at most; "Cancel" has the focus _(my call)_.
- The conversation then leaves the list at once, and its open page goes back to the home page.

**Delete several.** "Select" in the sidebar puts a box before each conversation, search results included, with "Select all". One dialog covers them all, 50 at most _(my call)_: it lists those with unsaved work or that could not be checked, and counts the others. The page asks and deletes them one after the other, and names those that failed.

**What waits.** "Connected agents" shows "3 deletions waiting" for an agent, so that one that fails for ever is seen _(my call)_.

## How a deletion goes

1. **The history.** Behind the writes in progress of the conversation, one transaction deletes its events, turns and row, and adds a line to `pending_deletions`. If it fails, nothing is lost, not even the turn that runs.
2. **The turn.** Once it is committed, the running turn, or the one that waits for an answer, is stopped and forgotten (`abandon`). The messages that wait are gone with their rows, and the timers are cleared.
3. **The other tabs.** The core ends the event streams of this conversation. The browser connects again, gets a 404, and the page shows "Conversation not found", which already exists. `EventStream` only knows how to close all of them today.
4. **The agent.** The core sends `conversation_delete` now, at each connection of the agent, and every 10 minutes while the line is there _(my call)_: this one rule covers an offline agent, a failure and a restart of either side.
5. **On the agent.** It stops what still runs in the conversation and waits for its end, then removes in this order: the session, through a new `deleteSession` of `AgentDriver`; the file that names the Codex thread, only once the thread is gone; the folder. A step that fails does not prevent the folder from being removed.
6. **The acknowledgment.** The agent answers `done` once everything is gone, or was never there. The core then removes the line, for the agent of this connection only.

Edge cases:

- **A late event** of a deleted turn is acknowledged and dropped, as for any turn that nobody follows today. An agent that comes back with such a turn is told by the welcome to stop it.
- **A message sent from another tab** just as the conversation is deleted gets a 404. Today it would be a 503 that says "may have been recorded".
- **A second deletion** gets a 404, which the page treats as deleted. On the agent, it joins the removal in progress.
- **An agent of the previous version** would ignore the message: nothing is sent, and the line waits for its update.
- **An agent removed for ever:** its lines stay, a few bytes each with no text of the user, and are sent if it comes back.
- **An agent that changed provider** removes the sessions of both when it can. A Claude agent cannot delete a Codex thread: it logs it, and answers `done` _(my call)_.
- **A Codex agent without a valid login** cannot delete a thread, since `CodexSession` alone gives access to Codex, and only once the account is confirmed. The folder goes at once; the rest is tried again.

## What would be lost

`loss_request` reuses `searchFolder` and `withBorrowedRepository` of the Changes tab, so that no program of the repository runs. For each repository, it counts:

- **the files not committed:** those that differ from `HEAD`, new ones included, without the ignored ones;
- **the commits not pushed:** `rev-list --count HEAD --branches --not --remotes`;
- **the stashes:** `rev-list --count --walk-reflogs refs/stash`.

These two commands read the repository's own Git folder, as `merge-base` does today. Tried with Git 2.56 on the Mac, on a repository with a trap in `core.fsmonitor`, `gpg.program`, the pager and an alias, among others: none ran, although `git status` ran one. The image's Git remains to be tried.

- "Pushed" means as of the last fetch or push of the agent: nothing is downloaded. Without a remote, every commit counts.
- A repository that cannot be read is named as such, never counted as clean. A search cut before its end says so.
- `searchFolder` does not look below 5 levels nor in `node_modules`. This is why the dialog never says "nothing will be lost".
- The state is not read again at the click _(my call)_: the dialog says when the agent is working.

## Contract and database

**Core ↔ agent,** in the next free version: the quotas took 11, and the attachments may take 12.

| Message                               | Content                                                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loss_request` (core → agent)         | `requestId`, `conversationId`                                                                                                                    |
| `loss_answer` (agent → core)          | `requestId`, and a failure or: 50 repositories at most (`path`, three counts, or unreadable), how many are left out, `looseFiles`, `isSearchCut` |
| `conversation_delete` (core → agent)  | `conversationId`                                                                                                                                 |
| `conversation_deleted` (agent → core) | `conversationId`, `result`: `done` or `failed`                                                                                                   |

**Core ↔ front:** `PATCH /api/conversations/<id>` with `{ title }`; `DELETE /api/conversations/<id>`, 204; `GET /api/conversations/<id>/loss`, 409 with the reason when it cannot be checked; `GET /api/conversations?search=…`, 200 characters at most, the same answer as the list; `pendingDeletions` in the list of agents.

**Database,** one migration:

- `pending_deletions`: `conversation_id` (primary key), `agent`, `requested_at`. No foreign key, since the conversation is gone.
- **The foreign key `events_turn_id_fkey` is dropped** _(my call)_. It has no index: Postgres would read the whole `events` table for each turn deleted, and the core cuts a statement after 4 seconds. An index would take room on the largest table, and a migration has the same 4 seconds to build it. Every write already goes through the store, under the lock of the conversation.
- The events are deleted in blocks, and the whole transaction may take 30 seconds instead of 5 _(my call)_.

**The cost of the search.** `turns.message_number` leads to each message of the user through the primary key of `events`: one short read per message, without reading the answers nor the outputs, and without a new index. The comparison is on the text of the JSON, after its fixed start, with the searched words escaped in the same way: Postgres refuses to extract a field that holds a NUL character. Searching the answers would read the whole table, and miss sentences, since an answer is stored in pieces of 100 ms.

**Backups.** A deletion does not touch the dumps already made: they still hold the conversation, and `docs/installation.md` will say so. Restoring one brings back the history without the agent's files, and the agent says that it lost the context. A deletion restored with the dump is sent again, which is harmless.

## Errors and security

- **Paths:** the id is a UUID checked by the contract, so it cannot lead out of `~/sessions`. Tried with Node on the Mac: a link in the folder, or in its place, is removed and what it names stays.
- **A crash during the removal** leaves a part of the folder. The core has no acknowledgment, so it asks again and the agent goes on.
- **Read-only folders,** such as the module cache of Go, make the removal fail (tried: `EACCES`). The agent makes the folders writable, without following links, then tries once more. Files of `root`, which `sudo` can create, still fail: the answer is `failed`, and the reason is in the agent's log, as an error code without any path.
- **Rights:** these routes are behind the session, and the writes behind the check of the origin, like the others. An agent can only acknowledge its own deletions.
- **Secrets:** names of repositories are redacted as in the Changes tab. Searched words are never logged by the core, but are in the address, which a reverse proxy may log.
- **What may remain on the agent:** the id of a deleted thread in the SQLite files of Codex, seen by the prototype.

## Tests

One file per method, seen failing first. The most important:

- **Store:** `rename` keeps the date; `delete` removes everything of one conversation and nothing of another, and adds the line in the same transaction; `search` with quotes, `%`, `_`, a NUL character, and the word `text`, which is also the name of a field.
- **Service:** deletion while a turn runs, waits for an answer, starts, or waits for its agent; a failed commit that keeps the turn; a message that loses against a deletion.
- **Core ↔ agent:** offline, previous version, `failed` then `done`, an acknowledgment from another agent, a restart of the core before the answer.
- **Agent:** links, read-only folders, a folder already gone, a removal interrupted then repeated, a driver that ends late. The loss check joins the tests of the trapped repository, with no commit, no remote, a detached `HEAD` and a shallow clone.
- **Real programs:** `check:codex` deletes a thread, a thread with sub-agents, and an unknown one. For Claude, what `deleteSession` leaves in `~/.claude/projects/` is listed once by hand, and removed too: by its documentation, at least `memory/`.

## Delivery

1. Rename.
2. Search.
3. Contract, and the agent's side: the loss check, `deleteSession` of both drivers, the removal.
4. Core: the migration, the deletion, the queue and its acknowledgment.
5. Front end: the dialog, the pending deletions, `docs/interface.md` and `docs/installation.md`.
6. Deletion of several conversations.

**Steps 3 to 5 were delivered together,** before the others, for one conversation at a time. The code differs from the text above in two points:

- `AgentDriver` has no `deleteSession`. An agent that changed provider has the sessions of both, so `ConversationRemover` is given a `SessionKeeper` for each provider, whatever the driver in use;
- "Delete…" stands beside the title, alone until there is a pencil.

The attachments were merged first: the deletion took version 13 of the contract and the eighth migration, and removes their rows and their folder too.

**What the designs written at the same time add.** Whoever is merged second adapts:

- **attachments:** their rows go in the same transaction, and `~/sessions/<id>--attachments` with the folder; the search still expects the text right after the kind in a stored message;
- **drafts:** the page removes `shepod.draft.<id>` from the browser with `clearDraft`, once the message bar has left the screen, since it saves its text when it leaves. "Conversation not found" already does it. **Unread marks** are columns of `conversations`, and go with the row; their stream tells the other tabs of a deletion and of a new name;
- **migrations:** the fifth is that of the quotas and the sixth adds the state `cancelled`. Each of the others takes the next free number when it is merged; `Sidebar.svelte` is also changed by `feat/resizable-sidebar`.

## Decisions of the owner

The owner chose the recommended option of each.

1. **What does the search read?** (a) The titles only. (b) **The titles and your own messages** (recommended): you remember what you asked, and it costs little. (c) The agent's answers too: slow without a dedicated index, which takes room, and an incomplete result.
2. **Is deleting several conversations part of the first version?** (a) **Yes, by selection** (recommended): the conversations have already accumulated, and one dialog for each would discourage. (b) No, one at a time first: it saves the last pull request.
