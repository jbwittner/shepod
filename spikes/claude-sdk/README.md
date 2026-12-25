# Recordings of the Claude SDK

`record.ts` calls the Claude SDK with the options the agent's driver will use, and writes each SDK message as one line of `packages/agent/test/recordings/<scenario>.jsonl`. The driver's tests replay these files, so that no test calls Claude.

## Run it

The script lets Claude act without asking: it runs **only in its container**, as user `node`, and refuses to start elsewhere. Run these commands from the repository's root.

```bash
docker build -f spikes/claude-sdk/Dockerfile -t shepod-claude-recorder .
```

Without any account (`invalid-token.jsonl`):

```bash
docker run --rm -v "$PWD/packages/agent/test/recordings:/recordings" shepod-claude-recorder invalid-token
```

With the owner's token (`text`, `resumed`, `tool` and `stopped`, and an `aborted` exchange that is only summarized): run `claude setup-token`, then this command in zsh. It asks for the token without showing it nor writing it in the shell's history, and keeps it in a subshell, so that it is gone when the command ends:

```bash
(read -rs "SHEPOD_CLAUDE_OAUTH_TOKEN?Paste the token, then Return: " && export SHEPOD_CLAUDE_OAUTH_TOKEN && docker run --rm -e SHEPOD_CLAUDE_OAUTH_TOKEN -v "$PWD/packages/agent/test/recordings:/recordings" shepod-claude-recorder owner > /tmp/claude-recorder-summary.jsonl; echo "exit $?")
```

`-e SHEPOD_CLAUDE_OAUTH_TOKEN` takes no value: **never write the token on the command line**.

- A recording is written only when its scenario went as expected; otherwise the file of an earlier run is left as it was, and the run exits with 1.
- A token that holds spaces or does not start with `sk-ant-oat` is refused before any call, and the first answer that refuses the token ends the run. Both say so on the terminal.
- The summary, in `/tmp/claude-recorder-summary.jsonl`, has one line per exchange, including those that are not recorded (`aborted`, reusing a session id, resuming a stopped session), and an `{"unexpected": …}` line for a scenario that did not go as it should. A run replaces it.

## Before committing a recording

Every line goes through `redact()`, which replaces the token, anything shaped like an Anthropic key, e-mail addresses, home folders and, in a message's fields, account and organization values. It replaces every value of `rate_limit_info`, the state of the owner's subscription, by a made-up one of its type. It sees one line at a time, so it cannot remove what Claude streams in pieces.

**What the script guarantees:** it keeps an exchange in memory until it ends. For each content block, it compares the redacted deltas, joined, with the redaction of the raw deltas, joined, its token included. If they differ, the recording is never written, and the run exits with 1. This covers only what `redact()` recognizes, in the text, thinking and tool input deltas of one block: not a secret cut over two blocks or messages, nor an encoded one (base64, for example).

Check the folder again before committing, and always for recordings made by an image built before this guarantee. This needs `pnpm install`, but neither a token nor a container:

```bash
node spikes/claude-sdk/check.ts packages/agent/test/recordings
```

It names files, never what they hold. It does not know your token, and sees only redacted files, so it reports a file that has, in a line or in a block's joined deltas, something `redact()` would still replace, or `<token>`, `<email>` or `<home>` in the joined deltas: what follows a placeholder there may be the rest of the secret. A harmless one is reported too (Claude writing a whole home path in one delta): record again, or read that block.

Still read the files: they list what the account makes available to Claude, such as MCP servers.

`pnpm check` lints this spike but runs neither its typecheck nor its tests:

```bash
pnpm --filter @jbwittner/shepod-spike-claude-sdk typecheck
pnpm --filter @jbwittner/shepod-spike-claude-sdk test
```

## What was observed

SDK `@anthropic-ai/claude-agent-sdk` 0.3.355 (Claude Code 2.1.355), streaming input.

With a wrong token:

- **A wrong token** gives, after two `system:api_retry` messages with `error_status: 401`, an `assistant` message with `error: "authentication_failed"`, then a `result` whose `subtype` is `success` with `is_error: true`.
- **The SDK throws after an error result:** reading the query fails with `Claude Code returned an error result: …`, after the result was received.
- **`getSessionInfo(id, { dir })`** is undefined before the session exists, and defined after a first turn that failed. `sessionId: id` is then refused: `Session ID <id> is already in use`.
- **`getSessionInfo()` reads the calling process's environment** (`CLAUDE_CONFIG_DIR`), not the `env` option given to `query()`: with the variable only in that option, it does not find the session.

With the owner's token:

- **After `interrupt()`** during a tool come two `user` messages (the `tool_result`, then `[Request interrupted by user for tool use]`), then a `result` with `subtype: "error_during_execution"`, and **the SDK then throws**. The turn is stopped, not failed. The query did not need to be aborted.
- **After `abort()`** there is no result: the SDK throws `Claude Code process aborted by user`.
- **A session stopped in its first turn**, either way, can be resumed. `getSessionInfo` is then defined and `sessionId: id` refused: in every case tried, `getSessionInfo` was undefined exactly when `sessionId: id` was accepted.
- **The `tool_result` of an interrupted tool** is a long text written for Claude: it should not be shown as the tool's output.
