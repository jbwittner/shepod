# Telling the user that an agent needs them

December 27, 2026 · design · approved by the owner on the same day, with every recommended option of its last section. Points marked _(my call)_ are the builder's. It completes the [V1 design](2026-12-18-v1-scope-design.md) and the [questions](2026-12-23-questions-design.md), and lifts one non-goal of the V1 design, [below](#decisions-of-the-owner).

## Intent

A turn lasts minutes, so the user looks elsewhere. Today nothing calls them back: the sidebar says "running…" and "waits for your answer" only, so a finished, a failed and an already read conversation look the same, and a question is lost after 5 minutes (`SHEPOD_QUESTION_TIMEOUT`), when the agent decides alone. A hidden tab does not even know: the lists are read every 10 seconds, and only while the page is visible (`VisiblePoller`).

## Goals

- **The sidebar tells what the user has not seen yet:** a finished turn, a failed one, a question, a question that the agent answered alone. Seen on one device is seen on all.
- **The tab's title counts** the conversations that need the user.
- **A browser notification** for the same four facts while a page of Shepod is open, even hidden, and never for what is on the screen.
- **A question says when it ends,** in the sidebar and in its notification, and reminds once before the end.

## Non-goals

- The phone layout, and a notification on a phone that has no open page, except through the webhook of the last step.
- Web Push, a service worker, an installable application.
- Sounds, a badge on the icon, a choice of the kinds to notify: one switch for all.
- A mark that stays once the conversation was seen: a failed turn that was seen looks like any other.
- A mark per user: V1 has one actor (`OWNER_ACTOR`). V2 moves the two columns to a table per user.

## Anti-goals

- The words of an agent, a question or a failure in a notification: they may hold a secret, and a locked screen shows them.
- A permission asked when the page loads.
- Three tabs that show three notifications, or a notification for the conversation being read.
- A browser that hangs because Shepod holds too many connections: over HTTP/1.1, a browser gives one site six.

## Approaches

| Approach                                              | For                                                                       | Against                                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Marks in the core, notifications by an open page**  | no new secret, nothing leaves the installation, works in every browser    | silent once every page is closed, or the computer sleeps                                                                                 |
| The same, **and one outgoing webhook** (ntfy) at last | reaches a phone, page closed; one request of the core, one variable       | a V1 non-goal; a line of text goes to a service outside; the core calls out                                                              |
| Web Push with a service worker                        | page closed, no third service to run; the text is encrypted for the phone | VAPID keys, a table of subscriptions, a library, the core calling the push services; on an iPhone, only for an installed web application |

**Recommended:** the first one, built so that the second adds one step. The marks and the stream are needed by all three. Marks kept by the browser alone (`localStorage`) were set aside: they differ on each device, and the core could not know what was seen before it calls out.

## What the user sees

```
┌ developer · online ───────────── ⌄ ┐      tab:  (3) Fix the login · shepod
│ ● Fix the login          finished  │
│ ● Add the export           failed  │      notification:
│ ▌ Which database?                  │        shepod · developer
│ ▌ waits for your answer · 4 min    │        Waits for your answer, 5 min left
│ ● Rename the module  decided alone │        "Which database?"   ← the conversation's title
│   Update the docs        running…  │
│   Old conversation                 │      header:  [Notify me]  Configuration
└────────────────────────────────────┘
```

- **A mark** is a dot, a bold title and a word: "finished", "failed" in the colour of errors, "decided alone" in amber. A waiting conversation stays amber as today, with the time left, by the minute _(my call)_.
- **A folded agent** still shows its marked conversations, as it does for those that wait.
- **The title** starts with the number of conversations that wait or have a mark, and has none at zero.
- **"Notify me"** is a button of the header. A click asks the browser's permission, the only moment it is asked. Then it is a switch, kept by the browser like the theme. It says "blocked by the browser" when the permission was refused, and is absent where the browser has no notifications.
- **A notification** names the agent, what happened and the conversation's title, nothing else. A click brings its tab to the front and opens the conversation; it closes by itself once the conversation is seen anywhere.

## Behaviour

- **What sets a mark,** in the transaction that stores the event: `question_asked`, `turn_failed`, `question_closed` with `timed_out`, and `turn_completed` when no message waits behind it _(my call)_: a queue of five messages notifies once. A newer mark replaces the older one.
- **What removes it:** the question closes otherwise (answered, stopped); the user sends a message to the conversation; or a page says it was seen. `turn_stopped` sets none: the user did it.
- **Seen** means: the conversation is open in a tab that is visible and has the focus, and the page received the event of the mark. The page then posts the number of the last event it shows. The "Changes" tab counts too: the question card stays visible there.
- **Two seconds of grace** _(my call)_: a page waits that long before it notifies, and drops the notification if the mark is gone. So a conversation on the screen of this browser, or of another device, stays silent, and no tab needs to know what the others show.
- **One tab notifies:** the one that holds a lock of the browser (Web Locks). It alone holds the new stream, gives the lists to the other tabs (`BroadcastChannel`), and shows the notifications, each with a `tag` made of the conversation and the event. When it closes, another tab takes the lock. A browser without Web Locks lets each tab hold the stream _(my call)_.
- **A page that loads notifies nothing:** the marks that were there are in the sidebar. After a cut of the stream, the page compares the new list with the one it had, and notifies what came meanwhile.
- **A question about to end:** when 60 seconds are left and the question lasts 2 minutes or more, one reminder, if nobody saw the question _(my call)_. With `never`, no time is shown and nothing reminds.
- **Limits said in the documentation:** a browser may freeze or discard a hidden tab, and "do not disturb" hides notifications; the sidebar and the title still tell at the return.

## Contract, database and variables

- **The agent's contract does not change:** `question_asked` already carries `timeoutSeconds`. Nothing meets version 11 of `feat/quotas`.
- **`ConversationSchema`** gains two optional fields: `unseen` (`kind`: `question`, `completed`, `failed` or `decided_alone`; `number`, the event that set it) and `waitingUntil`, the date of the question's end, absent without a limit. The core computes it from the date of `question_asked`, as the question card does today.
- **`POST /api/conversations/<id>/seen`** with `{ number }`, answers 204. It removes the mark when its event is not after this number; a number after the last event is refused (400).
- **`GET /api/events`,** the global stream that the V1 design plans (point 3), for the conversations only: a first event with the whole list, then one event with the row of each conversation that changes (created, started, asking, ended, seen). No `Last-Event-ID`: a reconnection gets the list again. Keepalive and shutdown as the stream of a conversation. The 10-second poll keeps the agents and the core's state, and the conversations only while the stream is down.
- **Database,** one migration, with the next free number: `unseen_kind` and `unseen_number` on `conversations`, both null or both set. Existing conversations get none: an update lights nothing up.
- **Variables:** none, except `SHEPOD_NOTIFY_URL` with the webhook.

### The webhook

`SHEPOD_NOTIFY_URL`, a secret of the core: the address of an ntfy topic, which anyone who knows it can read and write. The core posts one line of plain text 20 seconds after a mark that is still there, so that an open page silences it: `developer waits for your answer (5 min)`. Never the title, and no link, since the core does not know its public address. One try, 5 seconds, and a failure is logged without the address. Discord expects another format, and stays out _(my call)_.

## Errors and security

- The page of a signed-in user is always a secure context: the session cookie is `Secure`, so it exists over HTTPS or on `localhost` only. Notifications need nothing more.
- A notification is plain text, cut at 80 characters, built by `Notification`: no HTML, no picture, no address of the installation.
- `seen` and the stream are behind the session, like every route of `/api`; the cookie is `SameSite=Strict`.
- **The title is the first line that the user wrote,** not masked. Whoever pastes a token as the first line of a message sees it in a notification, as in the sidebar.
- The stream of a session that ended answers 401: the page goes to the sign-in, as for a conversation.
- A `seen` that fails is sent again at the next focus. The mark stays meanwhile, which is the safe side.

## Tests

One file per method, in the `test/` folder of each module.

- **common:** `front-api/conversations/ConversationSchema.test.ts`, `front-api/workspace-events/WorkspaceEventSchema.test.ts`, `front-api/paths/`.
- **core, store** (real Postgres): `typeorm-conversation-store/append.test.ts` for each event that sets, replaces or removes a mark, and the queue; `markSeen.test.ts` for an older number, the same, a later mark; `addTurn.test.ts`; `migrations/`.
- **core, service and routes:** `conversations-service/markSeen.test.ts`, `list.test.ts` for `waitingUntil`, also after a restart; `workspace-stream/publish.test.ts` and `subscribe.test.ts`; `workspace-events-controller/follow.test.ts` for the list first, a change during the read, 401, the shutdown; `app/post-seen.test.ts`.
- **front** (`src/lib`, plain TypeScript): `notices/noticesFor.test.ts` for two lists compared, the first list, the reminder; `notice-text/noticeText.test.ts`, which proves that no word of an agent is in it; `notifier/notify.test.ts` with a fake `Notification` and a fake clock for the grace; `notification-setting/`; `tab-leader/` with fake locks; `workspace-stream/openWorkspaceStream.test.ts`; `seen-reporter/report.test.ts`; `page-title/pageTitle.test.ts`; `conversations/shownConversations.test.ts`.
- **By hand, once:** Chrome, Firefox and Safari on the Mac, two tabs, the permission refused, a second device.

## Delivery

1. **The marks:** contract, migration, store, `seen`, sidebar and title. Useful alone; the marks arrive with the poll.
2. **The global stream,** with the lock between tabs. The sidebar is then live in a hidden tab.
3. **The notifications:** the button, the text, the grace, the click.
4. **The time of a question:** `waitingUntil`, the sidebar's time left, the reminder.
5. **The webhook.**

Each step updates `docs/interface.md`; the last one also `docs/configuration.md` and `packages/core/dev.env.example`.

## Overlaps

- `feat/resizable-sidebar` changes `Sidebar.svelte` and the `(app)` layout, which steps 1 and 3 change too: whoever merges second rebases.
- `feat/quotas` adds `GET /api/quotas`, read by a poll: it could later travel in the global stream. No conflict in the agent's contract.
- **Deleting a conversation** needs a "removed" event in the stream, and renaming one sends its row. **Queued messages** decide when "finished" is notified. **Drafts:** a click on a notification changes the conversation of the tab, so a message being written there is lost until drafts are kept. **Attachments** and the others may also take migration 5.

## Decisions of the owner

The owner chose the recommended option of each.

1. **When every page is closed.** (a) Nothing: the marks wait for the return. (b) The webhook above, which lifts "Notifications (Discord) and incoming webhooks" of the V1 non-goals for one outgoing request, with no Discord and nothing incoming. (c) Web Push. **Recommended: (b), as the last step.** A question lasts 5 minutes; away from the desk, only a phone can tell. (c) costs several times more, and needs the phone work that is set aside.
2. **The conversation's title in a browser notification.** (a) Shown. (b) Only the agent and what happened. **Recommended: (a).** With several conversations per agent, "developer finished" does not say which; the title is the user's own first line, and already in the sidebar. The cost: a locked screen may show it.
3. **A question that nobody saw.** (a) One reminder 60 seconds before the end. (b) No reminder. (c) A notification that stays on the screen until dismissed, where the browser allows it. **Recommended: (a).** It changes nothing in what the agent does: a longer wait stays the choice of `SHEPOD_QUESTION_TIMEOUT`.
