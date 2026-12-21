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

With the owner's token (`text`, `resumed`, `tool` and `stopped`, and an `aborted` exchange that is only summarized): run `claude setup-token`, then put the token in the environment variable `SHEPOD_CLAUDE_OAUTH_TOKEN` without writing it in the shell's history, for example:

```bash
read -rs SHEPOD_CLAUDE_OAUTH_TOKEN && export SHEPOD_CLAUDE_OAUTH_TOKEN
docker run --rm -e SHEPOD_CLAUDE_OAUTH_TOKEN -v "$PWD/packages/agent/test/recordings:/recordings" shepod-claude-recorder owner > /tmp/claude-recorder-summary.jsonl; echo "exit $?"
unset SHEPOD_CLAUDE_OAUTH_TOKEN
```

`-e SHEPOD_CLAUDE_OAUTH_TOKEN` takes no value: **never write the token on the command line**.

The script prints one summary line per exchange, including those that are not recorded (`aborted`, reusing a session id, resuming a stopped session), here in `/tmp/claude-recorder-summary.jsonl`, and one `{"unexpected": …}` line, with exit code 1, for a scenario that did not go as it should.

## Before committing a recording

Every line goes through `redact()`, which replaces the token, e-mail addresses, home folders and account or organization fields. It sees one line at a time, so it misses what Claude streams in pieces, over several deltas. After each exchange, the script joins the deltas of each content block and checks them: a recording that holds a secret this way is deleted, and the run exits with 1.

Check the folder again before committing. This needs `pnpm install`, but neither a token nor a container; it does not know your token, and finds Anthropic keys by their shape. It names the offending files, never what they hold:

```bash
node spikes/claude-sdk/check.ts packages/agent/test/recordings
```

Still read the files: they list what the account makes available to Claude, such as MCP servers.

`pnpm check` lints this spike but runs neither its typecheck nor its tests:

```bash
pnpm --filter @jbwittner/shepod-spike-claude-sdk typecheck
pnpm --filter @jbwittner/shepod-spike-claude-sdk test
```

## What was observed

SDK `@anthropic-ai/claude-agent-sdk` 0.3.353 (Claude Code 2.1.353), streaming input.

With a wrong token:

- **A wrong token** gives, after two `system:api_retry` messages with `error_status: 401`, an `assistant` message with `error: "authentication_failed"`, then a `result` whose `subtype` is `success` with `is_error: true`.
- **The SDK throws after an error result:** reading the query fails with `Claude Code returned an error result: …`, after the result was received.
- **`getSessionInfo(id, { dir })`** is undefined before the session exists, and defined after a first turn that failed. `sessionId: id` is then refused: `Session ID <id> is already in use`.
- **`getSessionInfo()` reads the calling process's environment** (`CLAUDE_CONFIG_DIR`), not the `env` option given to `query()`: with the variable only in that option, it does not find the session.

Waiting for the run with the owner's token:

- which messages follow `interrupt()`;
- which messages follow `abort()`;
- whether a session stopped in its first turn can be resumed;
- whether `getSessionInfo(id, { dir })` is undefined exactly when `sessionId: id` is accepted, after a stop too.
