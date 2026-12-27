# The changes of an agent

December 27, 2026 · design · approved by the owner on the same day: read from the agent on demand, and compared with `origin`. Points marked _(my call)_ are the builder's.

## Intent

An agent changes files in the folder of its conversation. The user wants to see which ones, with their diff, without GitHub and without opening the container.

## Goals

- A "Changes" tab beside the conversation: the modified files of each Git repository of the folder, and the diff of a file on click.
- **Committed work stays visible:** the comparison is with the point where the branch left `origin`.
- **Reading runs no program that the repository configures.**
- Nothing in the repository changes, not even its index.

## Non-goals

- Changing, undoing or committing anything from the screen.
- Following the changes while the agent works: a button reads them again.
- Telling which message changed what.
- Reading them while the agent is offline.

## Anti-goals

- A repository that runs a command because someone looked at its diff.
- An empty list that hides a failure.
- A copy of the user's files in the core's database.

## Approaches

| Approach                                          | For                               | Against                                                  |
| ------------------------------------------------- | --------------------------------- | -------------------------------------------------------- |
| **Ask the agent on demand** (owner's choice)      | always up to date, nothing stored | nothing to read while the agent is offline               |
| Keep a copy in the core after each message        | works offline                     | soon out of date; the user's files in the database       |
| `git diff` in the repository, with safety options | very short                        | **runs programs:** no option turns off its clean filters |

## Reading without running anything

Tried with Git 2.56 on a repository that sets a trap in each place. `git diff` with every option that turns something off (`core.fsmonitor=false`, `core.hooksPath=/dev/null`, `--no-ext-diff`, `--no-textconv`) still ran the `clean` and `process` filters, which have names chosen by the repository.

So the agent never compares files with the configuration of the repository:

1. It creates an empty Git folder of its own in a temporary folder, whose `alternates` file borrows the objects of the repository.
2. It copies the index there, with its date: Git compares this date with those of the files, to doubt a file changed right after the index. It then records the files that are not tracked in this copy only, as empty ones (`git update-index --index-info`).
3. It compares with that Git folder, and the folder of the repository as the working tree. A `.gitattributes` may still name a filter, a `textconv` or a diff program: without a configuration that defines it, Git ignores the name.

Tried again with this method, on the Mac (Git 2.56) and in the image of the agent (Git 2.47): no trap ran, and the repository did not change.

The commands that need the references of the repository (`rev-parse`, `symbolic-ref`, `merge-base`) do read its configuration, but touch no file of the working tree, and run nothing. Every command gets an environment of its own: no system nor user configuration, no fetch of missing objects, no prompt, and none of the agent's variables. Submodules are never compared, since Git would run `git status` inside with their own configuration: each one is a repository of its own in the list.

## What is compared

- **The base:** the merge base of `HEAD` and `origin/HEAD`, or `origin/main`, or `origin/master`. Without any of them, `HEAD`; the same when no common commit is found, such as in a shallow clone, and the screen says so. Without any commit, nothing: every file is new.
- **The state compared with it:** the files on the disk, so both the commits of the branch and what is not committed yet. A file that also differs from `HEAD` is marked "not committed".
- **Files that Git ignores** are left out, with the `info/exclude` of the repository. The ignore file of the agent's own Git configuration is not read.
- **Git LFS:** its filter does not run, so an LFS file whose date is that of the index, such as right after a clone, is shown as modified although it is not. Tried, and accepted _(my call)_: running the filter is what this design refuses.
- Renames are shown as a deletion and a new file _(my call)_: finding them costs a comparison of every pair.

## On the screen

The tab lies over the messages, which stay as they were: the answer still arrives, and the draft and the place in the conversation are kept. The message bar and the questions of the agent stay visible in both tabs _(my call)_.

## The contract, version 9

| Message                          | Content                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| `changes_request` (core → agent) | `requestId`, `conversationId`, and `file` (`repository`, `path`) for the diff of one |
| `changes_answer` (agent → core)  | `requestId`, and the list, the diff, or a failure                                    |

- An agent of version 8 is told apart by its contract version, and the screen says that it must be updated.
- The core waits 20 seconds, and the agent gives up after 15. A connection that closes ends the wait at once.
- The answer goes to the screen through `GET /api/conversations/<id>/changes` and `GET /api/conversations/<id>/changes/diff?repository=…&path=…`, behind the session. Nothing is stored nor logged.

## Limits

- 500 files for all the repositories, 50 repositories, 200 files outside of any repository, and 700 kB for the whole list, since the core refuses a message of 1 MiB. The screen says how many are left out.
- 100,000 characters for a diff, cut at the end of a line, unless this line is very long. The screen says that it is cut.
- A file of more than 5 MB is shown as a binary one: comparing it would take too much memory.
- One request at a time for each agent: the others wait, and their wait counts in the 15 seconds.
- Repositories are searched 5 folders deep, never through a symbolic link nor in `node_modules`, and in 20,000 folders at most. The screen says when the search stopped before its end.

## Secrets

The agent masks the tokens that Shepod knows, and any JWT, before it cuts the text. A path that holds one is masked too. **Any other secret written in a file that Git does not ignore is shown.**

## Tests

- The trapped repository: hooks, fsmonitor, textconv, external diff, `clean` and `process` filters, and the same in a submodule. The test first proves that each trap works with the ordinary Git.
- No repository, several, nested, a linked worktree, no commit, no `origin`, a detached `HEAD`, a broken repository beside a good one.
- Untracked, binary, deleted, empty and very large files, strange names, symbolic links.
- The core: offline, too old, silent or disconnected agent, and an answer that belongs to another connection.
