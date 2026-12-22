# The interface

What Shepod looks like today, screen by screen. The agents and conversations shown here are sample data.

## Sign in

One access token opens the interface: the one set on the core, in `SHEPOD_FRONT_TOKEN`. The session lasts 30 days.

![Sign-in page asking for the access token of the instance](images/interface/sign-in.png)

## Start a conversation

Choose an agent, describe the task, then press "Start". The agents and their conversations stay in the sidebar:

- click an agent there to write to it at once: it is already chosen, and the cursor is in the message;
- the arrow next to an agent hides or shows its conversations, and "Collapse all" leaves only the agents. The browser remembers it.

![New conversation screen with four agents, web-shop selected and a task written](images/interface/new-conversation.png)

## Follow the agent's work

The answer arrives as it is written, with one line per tool the agent uses: `…` while it runs, `✓` when it is done, `✗` when it failed. "Stop the turn" interrupts the agent.

![Turn in progress, with the tools used so far and the "Stop the turn" button](images/interface/running-turn.png)

Answers are shown formatted, with highlighted code, a button to copy it, and tables.

![Finished answer with a code block and a table](images/interface/conversation.png)

A stopped turn stays in the conversation, and a failed one says why. You can write again after either.

![Conversation with a stopped turn, then a failed one and its reason](images/interface/stopped-and-failed.png)

## Configuration

![Theme choice in the header, and an agent that is not ready because SHEPOD_CLAUDE_OAUTH_TOKEN is missing](images/interface/configuration.png)

**In the interface**, the only setting is the theme: dark (the default), light, or the system's. The browser remembers it.

**Everything else is set outside the interface**, with environment variables on the core and on each agent. The interface shows the result:

| What you see         | What it means                                          | Where to act                                                                              |
| -------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| an agent in the list | it has an entry in the core's `SHEPOD_CORE_TOKENS`     | [add an agent](installation.md#add-an-agent)                                              |
| `offline`            | the agent is not connected to the core                 | start it, and check its `SHEPOD_AGENT_NAME`, `SHEPOD_CORE_TOKEN` and `SHEPOD_CORE_URL`    |
| `not ready`          | the agent is connected, but misses what its card names | set the missing variable on the agent, often `SHEPOD_CLAUDE_OAUTH_TOKEN`, then restart it |
| `needs updating`     | the agent's version is too old to run turns            | update the agent                                                                          |

The [configuration guide](configuration.md) lists every variable and secret.

## Light theme

![The same conversation in the light theme](images/interface/conversation-light.png)

## On a phone

The conversation takes the whole screen; the menu button opens the agents, the conversations and the theme.

<img src="images/interface/phone-conversation.png" width="300" alt="Conversation on a phone"> <img src="images/interface/phone-agents.png" width="300" alt="Agents and conversations menu on a phone">
