# The interface

What Shepod looks like, screen by screen. The agents, conversations and repository shown here are sample data.

## Sign in

Paste the access token of your installation: the `SHEPOD_FRONT_TOKEN` of the core. The session lasts 30 days.

When it ends while you are in a conversation, the sign-in page opens by itself, and signing in brings you back to that conversation, with the text you were writing. From any other page, you arrive on "New conversation".

"Sign out" removes [the drafts](#a-message-being-written) of this browser. Its other tabs go to the sign-in page at once, without the text that was being written there. In each of these tabs, signing in again opens "New conversation". Only "Sign out" does: a session that ends by itself keeps them, and so does closing the tab.

![Sign-in page asking for the access token of the instance](images/interface/sign-in.png)

## Start a conversation

Choose an agent, describe the task, then press "Start". Each card says what the agent is for, which provider runs it and with which default model, and why it cannot answer when it cannot. The model can be changed for a message, among those that the agent offers; the first choice is its default. In a conversation with a Codex agent, the page warns beside the choice when another model would answer: Codex may replace the history with a summary when the model changes.

The agents and their conversations stay in the sidebar:

- click an agent there to write to it at once: it is already chosen, and the cursor is in the message;
- the arrow next to an agent hides or shows its conversations, and "Collapse all" leaves only the agents. The browser remembers it;
- when the core does not give the agents or the conversations, the last ones stay, and an amber line says when they were read.

Below the agents, the sidebar shows how much of each subscription is used:

- each bar is one window of a quota, such as 5 hours or a week, with its share used and when it starts again. It is amber from 80%;
- Claude Code gives its quotas only while an agent works, Codex every few minutes. Past 15 minutes, a line says when the quota was last read: a use outside Shepod is not counted until the next reading;
- the agents that share a subscription share its bars. With several subscriptions of one provider, the names of their agents tell them apart: Shepod does not know the name of the account. Claude Code tells it nothing but its token, so two agents with two tokens of the same subscription have their own bars, which say the same;
- nothing is shown until an agent has read a quota.

![New conversation screen: four agents, developer selected, and a task written](images/interface/new-conversation.png)

## A message being written

What you write is kept as you type, in each conversation and on the "New conversation" page: you find it again after a change of page, a reload or a closed tab. The model you picked comes back with it, and so does the agent of a new conversation.

- **The drafts are in the storage of this browser,** never in the core, which only has [their files](#attach-files): another browser or another device does not have them.
- **Anyone who uses this browser profile can read them.**
- **A draft goes away once its message is sent.** Drafts older than 30 days are removed too, and so are the oldest ones beyond 50.
- **Two tabs on the same conversation follow each other.** A tab never replaces what you are typing in it, nor a text that ["Edit" or "Stop the turn"](#messages-that-wait) put back there, until you send or erase it. The last text written is the one kept: the text of the other tab is then on its screen only, and a reload there loses it.
- **When the browser refuses to keep drafts,** a line under the message says so: the text is then lost if you leave the page.

## Attach files

Add an image or any other file to a message, in a new conversation as in an open one: **paste it, drop it on the page, or press "+"**. The message needs a text too.

- **An image is seen by the agent at once.** Any other file, such as a log or a PDF, is put on the agent's disk, and the agent is told where: it opens it with its tools.
- **PNG, JPEG, GIF and WebP** are the images. One of more than 5 MB, or of more than 3,000 pixels a side, is given as any other file.
- **10 files and 25 MB at most in a message, 10 MB for each file.** A file beyond that is refused, and the page says which one and why.
- **A file leaves as soon as it is attached:** "Send" waits until all of them have arrived. `×` removes one. You can look at another conversation meanwhile; the browser warns you before a reload or a close, which would lose the files on their way.
- **A paste that holds both a text and an image,** as from a spreadsheet, gives the text only.
- **The files that have arrived stay with the draft,** and come back with ["Edit" or "Stop the turn"](#messages-that-wait), as the text does. A file that is never sent is deleted after 7 days; the page then says that it is missing.
- **While the agent asks a question,** "+" is off: an answer takes no file. Those already attached stay for the next message.

In the conversation, an image shows above its message, and opens in a new tab. Any other file is a line that downloads it.

> [!WARNING]
> **A screenshot can hold a secret.** Shepod masks nothing in a file: it goes to the provider of the agent, and stays in the core's database and in its backups.

## Messages that wait

You can write while the agent works: your message waits for the end of the current turn, or for its agent to come back. Until it starts, two buttons are under it:

- **"Remove"** cancels it: it leaves the conversation, and the agent never receives it;
- **"Edit"** cancels it too, and puts its text and its files back in the message bar, before what you are writing there. Sent again, it goes to the end of the queue. While another message is being sent, the text comes back once that one is taken or refused.

**"Stop the turn" cancels every message that waits,** so that the agent stays stopped. Their texts and their files come back in the message bar of the tab where you pressed it, the oldest first, before what you are writing there. A message sent after the stop waits, and starts as usual. When you stop a turn that asks a question, the texts come back in the bar of the answer.

"Edit" is not there while the agent asks a question: the message bar then sends your answer.

- **A message that has just started can no longer be cancelled.** The page says so: stop the turn instead.
- **The core may take up to a minute to answer** when its database is away. You can go on meanwhile, even in another conversation: the text of an edited message then goes to [the draft](#a-message-being-written) of its own conversation. It is lost only if you close or reload the page before the text is back.
- **When the database is away for more than 30 seconds during a stop,** the turn fails, and so do the messages that wait.
- **After "Stop the turn", the texts come back only while its conversation is open:** if you left it, open it again in the same tab. They are lost too if you close or reload the page before.
- **Every tab sees the message leave.** Its text goes to the tab where you pressed "Edit" or "Stop the turn"; another tab of this browser shows it too, unless you are typing there.

## Follow the work

The answer appears as it is written, with one line per tool: `…` while it runs, `✓` when it is done, `✗` when it failed. "Stop the turn" interrupts the agent, and [cancels the messages that wait](#messages-that-wait).

**Click on a command** to read it whole, with what it printed. This also works in an old conversation, and while the agent is offline:

- the output is read when you open the command; that of a command that runs comes when it ends;
- a long output is marked "(cut)": its first and last 16,000 characters are kept, and a line between them says how much is missing. Claude Code also cuts long outputs by itself, and the end is then lost: the page says so;
- an error message has its own block only when the provider gives it apart. Claude Code and Codex usually mix the errors of a command with its output;
- the commands that ran before this feature have no details.

**Click on a sub-agent** to see its work below its line, live: its messages, its commands, which open the same way, and its other tools.

- its line says how many steps it made: a step is a message or a tool;
- with Claude, the task that the agent gave it comes first. Codex does not say it;
- its messages come one by one, not letter by letter;
- the first 200 steps of each sub-agent are kept, and the block says how many are missing. A message is cut after 16,000 characters, and very long ones may be left out sooner;
- a sub-agent that it starts itself is one step, whose own work is not shown;
- the sub-agents that ran before this feature, or with an older agent, stay a line that does not open.

> [!WARNING]
> **An output can hold a secret.** Shepod masks the tokens it knows: those of Claude or ChatGPT, and the agent's `SHEPOD_CORE_TOKEN`. Any other secret that a command prints, of the agent or of a sub-agent, such as the content of a `.env` file or a key of your project, is stored in the core's database and shown here as it is. So is a known token that the command encodes, or a piece of one under 16 characters.

![Turn in progress, with the tools used so far and the "Stop the turn" button](images/interface/running-turn.png)

Answers are formatted: highlighted code with a copy button, tables, lists. The model that answered is written below.

![Finished answer with a code block, a table and the name of the model](images/interface/conversation.png)

A stopped turn stays in the conversation, and a failed one says why. You can write again after either.

![Conversation with a stopped turn, then a failed one and its reason](images/interface/stopped-and-failed.png)

## The changes of an agent

The "Changes" tab of a conversation shows what its agent changed in the conversation's folder. It only reads: nothing can be changed, undone or committed there.

- **Each Git repository has its block,** with its branch. The files are compared with the point where the branch left `origin`, so that the work already committed stays visible; "not committed" marks the rest. Without `origin`, they are compared with the last commit.
- **Click on a file** to read its diff. A very long one is cut, and a binary file, or one of more than 5 MB, is only named.
- **Files that Git ignores are not shown.** Outside of any repository, the files are only named.
- **Nothing is updated by itself:** "Refresh" reads the files again, and the open diffs with them.
- **The agent must be online,** since Shepod keeps no copy of these files.
- **A file of Git LFS may be shown as modified although it is not,** mostly right after a clone: Shepod runs no filter of the repository.

> [!WARNING]
> **A diff can hold a secret.** Shepod masks the tokens it knows, as for the commands. Any other secret, written in a file that Git does not ignore, is shown as it is.

## Delete a conversation

"Delete…", beside the title of a conversation, deletes it for good: its messages and their files in the core, and its whole folder and its session on the agent. **This cannot be undone.**

A dialog first says which work exists nowhere else: the files not committed, the commits not pushed and the stashes of each repository, and the files outside of any repository.

- **"No unsaved work found" is not a promise.** Files that Git ignores, such as a `.env`, are deleted without being counted, and Shepod does not look in very deep folders. "Pushed" means as of the last fetch or push of the agent.
- **When nothing can be checked,** because the agent is offline for example, the dialog says why, and you can delete all the same.
- **If the agent is working,** its turn is stopped, and the messages that wait are deleted too.
- **If the agent is offline,** the conversation leaves the screen at once, and its folder is deleted when the agent comes back. Until then, "Connected agents" shows "1 deletion waiting". When this line stays although the agent is online, read the agent's log: it says why the folder cannot be removed.
- **What the agent wrote elsewhere stays,** such as a repository cloned in its home. So do [the backups already made](installation.md#back-up-and-restore).

## Answer a question

An agent can ask you a question in the middle of a turn. An amber card then appears above the message bar, with the choices and the time left:

- one question with one choice to take: click it, or press its number when you are not writing;
- several questions, or several choices to take: select them, then press "Send these choices";
- or write your answer in the message bar, and press "Answer": only the text is sent, not the choices you selected.

Claude Code waits for your answer before it goes on. A Codex agent goes on working meanwhile: text and tools can arrive while the card is open, and the line under them says `is working, and waits for your answer`.

The conversation keeps the question, its choices and your answer. If nobody answers in time, the agent decides alone and the conversation says so. How long an agent waits is set with [`SHEPOD_QUESTION_TIMEOUT`](configuration.md).

In the sidebar, a conversation that waits for your answer is amber, and stays visible even when the conversations of its agent are hidden. On a phone, where the sidebar is closed, the menu button has an amber dot.

**If you answer too late:**

- once the page knows that the wait is over, the card is gone and the button of the bar is "Send" again: what you wrote leaves as an ordinary message;
- an answer sent just as the wait ends is refused, and the page says so. What you wrote stays in the message bar, to be sent as an ordinary message.

## Configuration

The "Configuration" page shows what your agents receive from [your Git repository](profiles.md). It is read-only: change the repository, and the change applies from the next message. "Fetch" reads the repository at once.

**Repository** lists the agents of `shepod.yaml`, with their profile, and the skills, with the agents that use them. An entry is "in use" when this Shepod has an agent of that name, and "unused" otherwise: several Shepods can share one repository.

![Repository tab: the version in use, three agents with their profile and skills, then the skills](images/interface/configuration.png)

Open an agent to see its settings, its `SOUL.md` and its skills.

![The researcher agent opened: effort, limits, SOUL.md and skills](images/interface/configuration-agent.png)

_This picture still shows "Permissions", a setting that [no longer exists](profiles.md#the-profile)._

**Connected agents** lists the agents of this Shepod only, online or not, and marks those that the repository keeps from working. It also shows how many [deletions](#delete-a-conversation) wait for each one.

![Connected agents tab: the state of four agents, one of which shepod.yaml does not list](images/interface/configuration-connected-agents.png)

The rest, such as tokens and ports, is set with [environment variables](configuration.md).

## After an update

A page that was open during an update of Shepod says so within seconds, with a "Reload" button. It never reloads by itself. [The message you are writing](#a-message-being-written) is there again after the reload, unless the browser refuses to keep drafts.

## Themes

Dark, light, or the system's: choose at the top of the screen. The browser remembers it.

![The same finished answer in the light theme](images/interface/conversation-light.png)

## On a phone

The conversation takes the whole screen. The menu button opens the agents, the conversations, the configuration and the themes.

<img src="images/interface/phone-conversation.png" width="300" alt="Conversation on a phone"> <img src="images/interface/phone-agents.png" width="300" alt="Menu on a phone, with the agents and their conversations">
