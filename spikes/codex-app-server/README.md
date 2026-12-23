# Codex app-server prototype

A throwaway prototype that drives `codex app-server` (`@openai/codex` 0.179.0) to decide what Shepod's Codex driver can rely on ([plan](../../docs/plans/2026-12-22-codex-prototype.md)). Nothing in `packages/` imports it.

## Run it

Turns run without asking: the prototype runs **only in its container**, as user `node`, with no extra privilege (never `--privileged`, `--cap-add` nor `--security-opt`). Never run its `codex` on your machine. Run these commands from the repository's root.

```bash
docker build -f spikes/codex-app-server/Dockerfile -t shepod-codex-prototype .
docker run --rm --entrypoint codex shepod-codex-prototype --version
```

A scenario is a file of `scenarios/` that exports `run(): Promise<boolean>`; its name is the file's name. It writes `transcripts/` and `results/` under `/out`, so mount a temporary folder there:

```bash
codex_out="$(mktemp -d)"
docker run --rm -v "$codex_out:/out" shepod-codex-prototype <scenario>
```

The exit code is 1 when the scenario returns false. An unknown name lists the known scenarios. Rebuild the image after any change of a file.

The transcript of `read-only` is not committed, because of its size (about 4 MB): only `results/read-only.json` is. To make it again, run `read-only` as above (about two minutes): it is written in `$codex_out/transcripts/read-only.jsonl`. Its exit code 1 is expected.

`pnpm check` lints this spike but runs neither its typecheck nor its tests:

```bash
pnpm --filter @jbwittner/shepod-spike-codex-app-server typecheck
pnpm --filter @jbwittner/shepod-spike-codex-app-server test
```

## Log in

The owner does the login, never an agent. It is kept in the volume `shepod-codex-home`, mounted on `/home/node`, the only place where `auth.json` lives: never display it nor copy it out.

1. In the security settings of ChatGPT, allow the login with a device code.
2. Start the scenario `login`, which writes Codex's `config.toml` in the volume, then waits for the login, 30 minutes at most:

   ```bash
   docker run --rm --name shepod-codex-login -v shepod-codex-home:/home/node -v "$codex_out:/out" shepod-codex-prototype login
   ```

3. Once it says that it waits, run this in another terminal, open the link that it shows, and enter the code there. Neither goes in a file, a chat or a screenshot:

   ```bash
   docker exec -it shepod-codex-login codex login --device-auth
   ```

The scenario then judges the login by itself and ends. To give up before, run `docker stop shepod-codex-login`: the checks made before the login are already written. Started again on a volume that holds a login, it says so and asks for nothing, but can no longer judge `login seen by a running app-server`. `-e LOGIN_TIMEOUT_MS=5000` makes the wait shorter, to try the scenario without logging in: its exit code is then 1.

The scenarios that use the account need the volume too:

```bash
docker run --rm -v shepod-codex-home:/home/node -v "$codex_out:/out" shepod-codex-prototype <scenario>
```

Rebuild the image before running `turns`. It starts seven short turns, each one once, and uses the owner's quota: run it once. It stops the turns by itself when one fails because of the login, the network, the server or a usage limit. To run some checks again without paying for all, name them in `TURNS_ONLY`, separated by commas:

```bash
docker run --rm -e "TURNS_ONLY=interruption,quotas" -v shepod-codex-home:/home/node -v "$codex_out:/out" shepod-codex-prototype turns
```

The checks are `models`, `full turn`, `question`, `resume after restart`, `lost session`, `interruption`, `parallel threads`, `quotas`, `dynamic tool` and `deletion`; those that they need are added. Such a run writes `turns-partial` files, and leaves those of the full run as they are. There is one transcript per check, such as `turns-full-turn.jsonl`; the results list those that this run wrote. The client answers `question` by itself, and interrupts that turn after 60 seconds. **Read them in full before committing them:** the account may show the names of its connectors there.

Run `renewal` last, once, after rebuilding the image: it replaces the tokens of the session, starts at most two short turns on the owner's account, then one with made-up tokens that OpenAI's servers must refuse. Its exit code is 1 when no token changed. Run it detached and without `--rm`, so that nothing cuts it and its log stays:

```bash
docker run -d --name shepod-codex-renewal -v shepod-codex-home:/home/node -v "$codex_out:/out" shepod-codex-prototype renewal
docker wait shepod-codex-renewal
docker logs shepod-codex-renewal
```

**Never run `docker stop`, `docker kill` nor `docker rm -f` on it:** cut between the use of the former tokens and the writing of the new ones, it would leave the owner logged out. It ends by itself, usually in about a minute, in fifteen at the very most. Once its log is read, `docker rm shepod-codex-renewal` removes it.

To see whether the login is still there, to log out, then to delete the volume:

```bash
docker run --rm -v shepod-codex-home:/home/node --entrypoint codex shepod-codex-prototype login status
docker run --rm -v shepod-codex-home:/home/node --entrypoint codex shepod-codex-prototype logout
docker volume rm shepod-codex-home
```

## Generated types

`schema/` holds the types of this version of Codex, committed exactly as generated, and not imported. They are generated by [OpenAI Codex](https://github.com/openai/codex) 0.179.0, Copyright 2025 OpenAI, under the Apache License 2.0. Its names prevail over any other reference. It was generated with `--experimental`: without it, `dynamicTools` and other experimental fields and methods are missing.

```bash
docker run --rm -v "$codex_out:/out" --entrypoint codex shepod-codex-prototype app-server generate-ts --experimental --out /out/schema
rm -rf spikes/codex-app-server/schema
cp -R "$codex_out/schema" spikes/codex-app-server/schema
```

### Differences with the December 18 reference

Compared with the protocol reference of the [December 18 plan](../../docs/plans/2026-12-18-shepod-milestone1-codex-app-server-prototype.md) (version 0.177.4), for the methods the scenarios use. Every method it names still exists under the same name. That reference abbreviates many types and lists only the useful notifications: what is called new or added below is what it does not list, which may already have existed in 0.177.4.

| Method or type                                          | What differs in 0.179.0                                                                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `initialize`, `initialized`                             | nothing that matters: `experimentalApi` and `requestAttestation` are still required; more optional capabilities                                                                                                          |
| `model/list`                                            | not described before: `{ cursor?, limit?, includeHidden?, modelProvider? }` gives `{ data: Model[], nextCursor }`; efforts in `supportedReasoningEfforts`                                                                |
| `account/read`                                          | the response adds `workspaceRouting`; `Account` types are `apiKey`, `chatgpt`, `amazonBedrock` and `gcp`                                                                                                                 |
| `account/rateLimits/read`, `account/rateLimits/updated` | the response adds `ordinaryUsageAllowed`, `rateLimitsByLimitId`, `accountId` and others; the snapshot adds `credits`, `spendControlReached` and others                                                                   |
| `thread/start`, `thread/resume`                         | many new optional fields, such as `permissions` (not with `sandbox`); the response's `sandbox` is a `SandboxPolicy` object                                                                                               |
| `thread/delete`                                         | optional `savedSideChatIds`                                                                                                                                                                                              |
| `turn/start`                                            | new optional fields, such as `effort` and `sandboxPolicy` (an object, not the `SandboxMode` of `thread/start`)                                                                                                           |
| `UserInput`                                             | `text` unchanged; `image` takes a `url` or a `fileId`; new `audio`, `localAudio`, `skill` and `mention`                                                                                                                  |
| `turn/interrupt`, `turn/completed`                      | unchanged                                                                                                                                                                                                                |
| `item/*` notifications                                  | the fields listed there are all present; `item/completed` also has an optional `contentTokenCount`; reasoning deltas carry a `summaryIndex` or `contentIndex`; also `item/plan/delta` and `item/fileChange/patchUpdated` |
| `ThreadItem`                                            | new types, such as `functionCallOutput`, `hookPrompt` and `sleep`                                                                                                                                                        |
| `thread/tokenUsage/updated`                             | the breakdown adds `cacheWriteInputTokens`                                                                                                                                                                               |
| `item/tool/requestUserInput`                            | unchanged; `autoResolutionMs` is deprecated for `isBlocking`                                                                                                                                                             |
| Dynamic tools (`dynamicTools`, `item/tool/call`)        | the call adds `supportedResultFormat`; the answer's content may also be `inputImage` or `inputAudio`                                                                                                                     |
| Skills                                                  | `skills/list`, `skills/extraRoots/set` (`{ extraRoots }`) and `skills/config/write` (`{ path? or name?, enabled }`)                                                                                                      |

The types of `config.toml` do not describe any skills setting (such as `skills.bundled.enabled`): only a run can tell whether Codex applies one.
