# Read-only agents, set aside

December 27, 2026 · design · **removed** by decision of the project owner. This page keeps what was built for Claude Code and what was tried for Codex, so that nobody starts again from nothing.

## The decision

`permissions: read-only` made an agent that runs no command and writes no file. It existed for Claude Code, and was refused for Codex. The owner removes it for both:

- an agent already runs in a container of its own, which is the boundary;
- no agent of the owner used it;
- for Codex, it would cost tools and a history of Shepod's own, on an experimental option.

**What it protected, and the container does not:** what is inside the container. An agent with every right can read its own secrets, send them away, and act with them, for example after reading a page or a repository that gives it orders. What limits this now: the smallest rights for each secret, a network policy, and an agent of its own, without other secrets, for a repository that is not trusted.

## What replaces it

- **A profile that still has `permissions` is refused,** whatever its value, and its agent takes no message. Ignoring `read-only` would give every right to an agent that its owner believes limited; accepting `all` would let one think that the setting still does something.
- **A version stored by an earlier core is not used:** it always holds `permissions`. The core reads the repository again at its start, as it always does; until then, the agents take no message.
- **An agent of the previous contract** requires the setting: the core sends it `all`.

## Claude Code: what was in place

The code is in the history, at commit `5d707c3`: `packages/agent/src/drivers/claude-profile.ts`, and `packages/agent/scripts/check-read-only.ts`, which tried each route with the real Claude Code and a fake API.

Claude Code takes the list of the tools that exist, so that a new tool of a later version stays out:

| Option of the SDK                                            | What it closes                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| `tools`                                                      | everything but reading, searching, the web, sub-agents and skills   |
| `settingSources: []`                                         | the hooks, the key helper and the settings of the repository        |
| `strictMcpConfig: true`                                      | the MCP servers of the repository and of the home folder            |
| `settings.disableAllHooks`                                   | the hooks, those of a skill included                                |
| `settings.disableSkillShellExecution`                        | the commands embedded in a skill                                    |
| `settings.permissions.deny`: `Agent(isolation:…)`, both ways | a sub-agent in a worktree, which writes files, or one run elsewhere |

As the settings of the project were no longer loaded, the driver gave the `CLAUDE.md` of the folder itself.

**Routes checked:** the tools, those of the profile's sub-agent and of the built-in one; a sub-agent in its own worktree, or sent elsewhere; the hooks, the key helper and the MCP server of the repository, then those left in the home folder; a sub-agent left in the home folder; a command embedded in a skill, the hooks of a skill, and a skill run by a sub-agent.

## Codex: what was tried

On December 27, 2026, with the real Codex 0.179.0 and a fake ChatGPT, in the Linux image of the agent, Codex's sandbox off, under `strace`. Each route ran on `gpt-6.3-astra` and `gpt-5.5`, but for the JavaScript of `exec`, which only the first has. It completes the [prototype](../../spikes/codex-app-server/RESULTS.md).

- **A, the isolated thread:** `thread/start` with `isolatedDynamicTools`, `ephemeral`, `environments: []`, `baseInstructions`, `developerInstructions` and `dynamicTools`. Codex then offers the tools of the client only.
- **B, the ordinary thread with its tools off:** `features.shell_tool`, `unified_exec`, `hooks`, `apps` and `multi_agent` off, no web search, `environments: []`, folder `untrusted`.

| Route                                                                                            | Every right  | B        | A                |
| ------------------------------------------------------------------------------------------------ | ------------ | -------- | ---------------- |
| command tool, `write_stdin`, script of a skill                                                   | open         | closed   | closed           |
| command tool asked back by the folder's `.codex/config.toml`                                     | open         | closed   | closed           |
| patch tool                                                                                       | open         | closed   | closed           |
| command or patch of a sub-agent, whose file asks for more                                        | open         | closed   | closed           |
| hooks of the home folder or of the conversation's folder; `notify`                               | open         | closed   | closed           |
| MCP server of the conversation's folder                                                          | open         | closed   | closed           |
| **MCP server of `~/.codex/config.toml`**, written after the start                                | open         | **open** | closed           |
| goal, or message, after a restart                                                                | open         | closed   | closed           |
| message queued after a restart                                                                   | open         | closed   | refused by Codex |
| profile changed from `all`, in the same process or after a restart                               | open         | closed   | closed           |
| model catalog, served by the network, that offers more tools                                     | open         | closed   | closed           |
| JavaScript of `exec` alone; 19 other names of tools; programs of Git's configuration; compaction | **no trace** | no trace | no trace         |

The last line proves nothing by itself, since nothing happens even with every right. With A, `exec` and these tools do not exist, and Codex does not start Git.

**With A,** 130 runs left no trace, half of them without any other setting. Each request offered one tool, ours. The only programs that Codex started were `lsb_release` and `getconf`.

**What A costs:**

- its thread is ephemeral, and `thread/resume` refuses it. After a restart, a new thread takes the former messages through `thread/inject_items`, once the `additional_tools` and the `developer` items are left out. The items come from `rawResponseItem/completed` (`experimentalRawEvents`), and Shepod would have to keep them;
- the tools that read, list and search files must come from Shepod, kept to the conversation's folder and the skills after the links are resolved: they run in its own process, which can read the login;
- the instructions of Codex, the skills and the questions to the user are no longer there: Shepod must give them;
- no web search, no MCP server, no sub-agent, and no `git log` or `git diff`, which are commands.

**Not verified:** a real ChatGPT account; what the real model does with injected items; Kubernetes.

## To take it up again

- **Claude Code:** take back the files above, and run the check again with the version of the SDK of that day.
- **Codex:** choose A. B forgets whatever tool a new version adds. Require `isolatedDynamicTools: true` in the answer to `thread/start`, and fail the turn without it; check the exact list of the tools of each request; and put every route of the table in `check:codex`.
- **Never a partial protection:** if one route stays open, the setting stays refused.
