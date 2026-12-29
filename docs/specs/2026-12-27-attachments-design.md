# Files attached to a message

December 27, 2026 · design · approved by the owner on the same day, with every recommended option of its last section. Points marked _(my call)_ are the builder's. Built on December 29, 2026, with the [differences](#what-changed-while-building) noted at the end.

## Intent

Today a message is a text of at most 20,000 characters, and nothing can be attached to it. To show a broken page to an agent, the user has to describe it. The user wants to paste a screenshot in the message bar, and the agent to see it.

## Goals

- **Attach by pasting, by dropping, or with a button,** in a new conversation as in an open one.
- **The model sees a screenshot at once,** with Claude and with Codex, without a tool.
- **Any other file reaches the agent's disk,** and the agent is told where it is.
- **The conversation keeps showing the files,** after a reload and while the agent is offline.
- **A file follows its message:** in the queue, after a cut, after a restart of the core.

## Non-goals

- **Files from the agent to the user** (`show_file`, a download): a design of its own, for which [the door stays open](#the-door-left-open).
- Files with the answer to a question of the agent.
- Editing an image, a preview of a PDF, or a long pasted text turned into a file.

## Anti-goals

- A file that runs something in the page of Shepod.
- A message that reaches the agent without its files, in silence.
- An image that makes every later message of the conversation fail.
- An agent that can read the files of another agent's conversations.

## Approaches

| Approach                                                            | For                                                            | Against                                                                                   |
| ------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Bytes in Postgres, downloaded by the agent over HTTP** (proposed) | one backup, a small `turn_start`, same port and token as today | the database grows; a proxy before port 8081 must let plain HTTP through                  |
| Bytes in Postgres, sent inside `turn_start`                         | no new route                                                   | JSON of tens of MB, a third larger in base64, sent again each time the turn is given      |
| Bytes in Postgres, sent in pieces on the WebSocket                  | no new route, and no huge message                              | pieces to order, resume and slow down by hand; they delay a stop and a ping behind them   |
| Bytes on the agent's disk only                                      | a small database                                               | no upload nor display while it is offline; the core still has to carry them to the screen |

The core cannot keep files itself: its disk is read-only, and its `/tmp` is a 200 MB memory disk within its 512 MB.

## What the user sees

```
┌──────────────────────────────────────────────────────────┐
│ [▣ pasted-1.png ×]  [server.log · 84 kB ×]  [video.mov ⚠] │
│ The button is cut on the right, see the screenshot.      │
│ (+) ● developer  [claude-opus-5-6 ▾]              [Send] │
└──────────────────────────────────────────────────────────┘
  video.mov: 10 MB at most.
```

- **Each file is sent to the core as soon as it is attached,** one after the other, with a small picture for an image and `×` to remove it. "Send" waits for the end _(my call)_: a file that is refused is then known before the message leaves.
- **Drop anywhere on the conversation.** The page also catches a file dropped elsewhere: the browser would open it, and the draft would be lost.
- **A paste that holds both text and an image,** as from a spreadsheet, gives the text only _(my call)_. A pasted image is named `pasted-1.png`.
- **A refused message keeps its files,** as it keeps its text today.
- **While a question is open,** the bar answers it: the button is off, and files already attached stay for the next message.
- **In the conversation,** an image shows above the text of its message, limited in height, and opens in a new tab. Another file is a line with its name and size, which downloads it.

## Limits

| Limit                    | Value                       | Why                                                                  |
| ------------------------ | --------------------------- | -------------------------------------------------------------------- |
| files in a message       | 10                          | _(my call)_                                                          |
| size of a file           | 10 MB                       | held whole in the core's memory _(my call)_                          |
| all files of a message   | 25 MB                       | _(my call)_                                                          |
| transfers at once (core) | 2 in, 4 out; the rest waits | `pg` reads `bytea` as hexadecimal text: about three times the file   |
| image shown to the model | 5 MB and 3,000 px a side    | [the limits of Claude](#what-the-model-receives), used for Codex too |
| a file never sent        | deleted after 7 days        | _(my call)_                                                          |

At worst, the transfers take about 150 MB of the core's 512 MB. Two time limits bound a slow peer: 2 minutes for an upload, 1 minute for a download.

**The WebSocket carries no file.** Its 1 MiB limit is for what an agent sends, and does not change.

**The backups grow twice as fast as the files,** since `pg_dump` writes them in hexadecimal: 20 screenshots of 500 kB a week make about 0.5 GB a year in the database, and 1 GB in the backup.

## How a file travels

1. **Upload:** `POST /api/attachments`, one file as the raw body, its name in a header, percent-encoded. A name in the address would stay in the logs of a proxy.
   - The body is read in the route, behind the session, and stops at 10 MB. A global body parser would read it before `SessionGuard`, for anybody.
   - The core computes its SHA-256, and finds its type in its first bytes. What the browser says of it is not used.
2. **Message:** `POST` of a conversation or of a turn gains `attachments`, a list of ids. In the transaction of the message, the core links these files to the conversation. One that is missing, or belongs to another conversation, refuses the message before anything is written.
3. **Turn:** `turn_start` names the files: id, name, type, size, SHA-256, and the dimensions of an image. They are read from the stored message, so a turn that waited or that is given again has them too.
4. **Download:** before it starts the driver, the agent reads each file with `GET /attachments/<id>` on the port of the WebSocket, with its `SHEPOD_CORE_TOKEN`. The address comes from `SHEPOD_CORE_URL`, `ws` becoming `http` and `wss` becoming `https`. No redirect is followed: the token would go with it.
5. **Disk:** the agent checks the size and the SHA-256, then puts the file in `~/sessions/<conversation>--attachments/<id>/<name>`. A file already there with the right SHA-256 is not downloaded again.

**Why this folder** _(my call)_: inside the conversation's folder, a file would show in the "Changes" tab, and could be committed. The [V1 design](2026-12-18-v1-scope-design.md#6-deleting-a-conversation-and-the-lost-disk) already deletes the `<id>--*` folders with a conversation.

### What the model receives

The user's text is stored and shown as written. The agent adds the list of the files after it, for the model only:

```
Files attached by the user:
- /home/node/sessions/3f…--attachments/a1…/pasted-1.png (image/png, 412 kB, shown above)
- /home/node/sessions/3f…--attachments/b7…/server.log (84 kB)
```

| File                                    | Claude                                       | Codex                                  |
| --------------------------------------- | -------------------------------------------- | -------------------------------------- |
| PNG, JPEG, GIF, WebP within the limits  | `image` block in base64, before the text     | `localImage` with the path on the disk |
| larger image                            | path only: the agent opens it with its tools | the same                               |
| PDF, text, archive, SVG, anything else  | path only                                    | path only                              |
| image, for a model that takes text only | does not exist today                         | path only, and the list says so        |

- **What the types say:** `SDKUserMessage` takes blocks of text, image and document (SDK 0.3.353 installed, 0.3.355 in the catalog). `UserInput` of Codex has `image` and `localImage` (0.179.0, `spikes/codex-app-server/schema`). **Neither was ever tried here:** the first thing to build is that check.
- **Why 3,000 px:** the [Claude API](https://platform.claude.com/docs/en/build-with-claude/vision) refuses an image over 10 MB in base64 or 8,000 px. Once a request holds more than 20 images, those of the former messages included, it advises 3,000 px at most. A larger one would then fail every later message. Claude reduces an image to 2,576 px at most anyway.
- **So a full 4K or 5K screenshot costs one more step,** in which the agent opens the file. A part of the screen does not.
- **Which Codex models see images** is in `inputModalities` of `model/list`, which the driver does not read yet. Every model in our recordings takes images.

## Edge cases

- **A message that waits** has its files in the core: they are downloaded when it starts.
- **A message sent again** may name the same ids, since a file belongs to the conversation, not to one message. "Edit", in the [design of the queue](2026-12-27-drafts-and-queue-design.md), can therefore put the files back with the text, and a saved draft can hold their ids. A draft whose file is gone says so. Today both carry the text only: `DraftContent` and `parseDraft` have to gain the ids, "Edit" and a stop have to give them back, and a draft without text, which is removed today, has to stay while it holds files.
- **A message cancelled before it started** keeps the state `cancelled` and its events. Its files stay linked to the conversation, and go with it.
- **The core restarts during a download:** the turn goes on. The agent tries again for as long as it keeps its turns, 15 minutes, and "Stop" ends the wait. The driver has not started, so nothing runs twice.
- **A file that cannot be had** (404, wrong SHA-256, full disk) fails the turn before the model is asked: "The file server.log could not be received: …". A 426 says that the core or a proxy does not serve files on this port.
- **The agent lost its disk:** an older file is not downloaded again; the user attaches it again.
- **An agent of the previous version** goes on with messages without files. With files, the message is refused with `agent_needs_update`: "This agent is too old to receive files: update it.". The core checks it again when a waiting message starts, and then fails the turn: such an agent ignores a `turn_start` that it cannot read, and the turn would hang.

## The contract, the API and the database

**Protocol version 12,** since the quotas took 11. `turn_start` gains `attachments`, left out when there is none, and `ATTACHMENTS_PROTOCOL_VERSION` names the version.

| Front-end API                                                                 | Change                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `POST /api/attachments`                                                       | new; 201 with id, name, type, size and dimensions; 413 when too big |
| `GET /api/attachments/<id>`                                                   | new; the bytes, also before the message is sent                     |
| `DELETE /api/attachments/<id>`                                                | new; a file that was never sent only                                |
| `POST /api/conversations`, `POST …/turns`, `user_message` in the event stream | gain `attachments`                                                  |
| `ApiErrorCode`, `HttpStatus`                                                  | gain `attachment_missing`, and 413                                  |

**One migration** creates `attachments`: `id`, `conversation_id` (null until sent, indexed), `name`, `media_type`, `size`, `width`, `height`, `digest`, `created_at`, and `content` (`bytea`). The bytes have their own store, so that no other query loads them; the events hold only the description of the files. An older core still runs on this database, but its page cannot read a conversation that holds files: its schemas refuse a field that they do not know.

**No environment variable changes** _(my call)_: the limits are part of the contract.

**Deletion:** the files go with their conversation, in the core and on the agent. [Deleting a conversation](2026-12-27-manage-conversations-design.md) deletes the rows of `attachments` and the `--attachments` folder. The core deletes the files that were never sent at its start, then every hour.

## Errors and security

- **Only PNG, JPEG, GIF and WebP are shown,** recognised by their first bytes. Everything else, SVG, HTML and PDF included, leaves as `application/octet-stream` with `Content-Disposition: attachment`.
- **Every file is served** with `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin` and `Cache-Control: private`.
- **The policy of the page does not change:** it allows images of its own origin and refuses `blob:`, so the small picture in the message bar is the uploaded file.
- **The core never decodes an image:** it reads its type and its dimensions in the header, within bounds. No image library is added.
- **An agent reads only the files of its own conversations:** the core finds it from its token, and answers 404 for any other id. Port 8081 still answers 426 to everything else.
- **Names:** the screen shows the name as given, without control characters, 255 characters at most. On the disk, everything but letters, digits, `.`, `-` and `_` becomes `_`, a name never starts with a dot, and its extension stays. The agent does this itself, and trusts neither the core nor the user; the same name goes to the model, so that a name can write no line of its own.
- **Files are written** with mode 0600, never executable, under a temporary name, then renamed. A link found on the way is refused.
- **The logs** have the id and the size, never the name nor the content.
- **A screenshot can hold a secret:** it goes to the provider, to the database and to its backups. `docs/interface.md` says so.
- **At the core's shutdown,** a download in progress is cut: today, only the WebSockets are, and the port would wait for it.

## Tests

Each one is seen failing first, with one file per method.

- **`common`:** the schemas and their bounds; the contract file of the new version.
- **Core, without a database:** the type and the dimensions, with cut headers, an HTML page named `.png`, an SVG; the name; the 10 MB, with and without `Content-Length`; an upload without a session, which is refused before its body is read; every header of each kind of file; the transfers that wait.
- **Core, with a real Postgres:** a message with a missing file, or with one of another conversation, writes nothing; the files never sent; a turn given again keeps its files; the migration.
- **Core, port 8081:** no token, another agent's file, a file never sent, a path with `..`, 426 for the rest, the shutdown during a download.
- **Agent, with a fake core:** SHA-256 and size, names, links, a file already there, a core that comes back, a stop during the wait, a full disk, a redirect.
- **Drivers:** the blocks given to Claude and the input given to Codex, for each line of the table above.
- **Front end:** the list of files as plain TypeScript: limits, order, refusal, removal, and a paste with both text and image.
- **`check:attachments`, new:** the real Claude Code with the fake API. The request must hold the image, on the next message too, and the check notes whether Claude Code reduces it. The fake API cannot prove the limits of the real one. It joins `providers` in the CI.
- **`check:codex`** gains the same case with `localImage`: the request to the fake ChatGPT must hold the image.
- **By hand, with the owner's logins:** one screenshot with each provider, and a PDF. The agent's image installs no PDF tool: whether Claude Code reads one without it is not known.

## Delivery

1. **The two checks with the real programs,** and `attachments` in both drivers. Nothing visible; if a provider refuses, the design changes here.
2. **The core:** migration, store, upload, serving, deletion of the files never sent.
3. **The contract:** `turn_start`, the download on port 8081, the agent's disk, the refusal of an older agent.
4. **The front end:** attach, paste, drop, show; then `docs/interface.md`, `api.md`, `architecture.md`, `tips.md`, and `configuration.md`: behind nginx, `client_max_body_size 11m`, since it refuses more than 1 MB by default.

The core and the agents are updated together. An agent of version 10 cannot connect to a core of version 12.

### The door left open

`show_file` can use the same table, the same serving rules and the same port, with an upload by the agent. Nothing here supposes that a file comes from the user, except the link made when a message is sent.

## Decisions of the owner

The owner chose the recommended option of each.

1. **Which files can be attached?**
   - **Any file, 10 MB at most (recommended):** a log, a PDF or a CSV costs almost nothing more once images work.
   - Images only: a little less to build, and logs still have to be pasted.
   - Any file, up to 50 MB: the core must then store and serve files in pieces, which is one more pull request.
2. **How long are they kept?**
   - **As long as the conversation (recommended):** what was shown stays readable. The database only shrinks once conversations can be deleted.
   - 90 days, then the name only: a bounded database, but old conversations lose their screenshots.
3. **Can a file be sent without text?**
   - **No (recommended):** "Send" stays off until something is written, as today. The text also gives the conversation its title.
   - Yes: faster for a screenshot of an error, but the agent guesses what is wanted, and the title is the name of the file.

## What changed while building

- **`check:attachments` is not in the CI yet:** it has to be added to the `providers` job of `ci.yml`.
- **The two providers take the images as planned:** `check:attachments` and `check:codex` show them in the request, on the next message too. The limits of the real APIs, and a PDF, still have to be tried by hand.
- **`HEAD /api/attachments/<id>`** says whether a file is still there: the page asks when it opens a draft, and after a refusal.
- **2 files out at once, not 4, each read from Postgres in pieces of 1 MB.** The figure of 150 MB was wrong. Measured in a container of 512 MB, with files of 10 MB: 107 MB without a transfer, 241 MB while 12 reads are asked at once, and 378 MB at worst after 25 seconds of reads and uploads without a pause. Read whole, the files took up to 449 MB, outside of a container.
- **`attachment_elsewhere`** tells a file that is in another conversation from one that is gone. The answer to the first message of a conversation may be lost: the second attempt then names files that the first one took.
- **A file on its way outlives the message bar:** the user may look at another conversation, and it joins the draft once it has arrived.
- **The 15 minutes of the agent** count for all the files of a message together.
- **The files that an answer leaves in the message bar** stay in the draft too, and the other tabs see them.
