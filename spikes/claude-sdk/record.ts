// Records real exchanges with the Claude SDK. Runs only inside its container: see README.md.
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  getSessionInfo,
  type Options,
  query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";

import { redact } from "./redact.ts";
import { splitsSecret } from "./secrets.ts";

/** The mounted folder that receives the recordings. */
const RECORDINGS_DIR = "/recordings";

/** A file that Docker creates in every container. */
const CONTAINER_MARKER = "/.dockerenv";

/** The variable that gives the owner's token to this script. */
const TOKEN_VARIABLE = "SHEPOD_CLAUDE_OAUTH_TOKEN";

/** The scenario that needs no account, also the name of its recording. */
const INVALID_TOKEN_MODE = "invalid-token";

/** The mode that runs every scenario needing the owner's token. */
const OWNER_MODE = "owner";

/** The token the invalid-token scenario sends; it is not a secret, so it is not redacted. */
const INVALID_TOKEN = "invalid";

/** How long the tool runs before the turn is stopped. */
const STOP_AFTER_MS = 3_000;

/** How long an interrupt may take before the query is aborted. */
const ABORT_AFTER_INTERRUPT_MS = 5_000;

/** How long one exchange may take before it is aborted. */
const EXCHANGE_TIMEOUT_MS = 180_000;

/** The exit code when a scenario did not go as it should. */
const EXIT_CODE_UNEXPECTED = 1;

const TEXT_PROMPT = "Answer with a short Markdown list";
const RESUMED_PROMPT = "Say in one sentence what your previous answer listed";
const TOOL_PROMPT = "Run `echo hello`, then say done";
const SLEEP_PROMPT = "Run `sleep 30` with the Bash tool, in the foreground, then say done";
const PROBE_PROMPT = "Answer with one word: ok";

/** One call of query(). */
type Exchange = {
  /** Names the scenario in the summary. */
  name: string;
  prompt: string;
  folder: string;
  configDir: string;
  session: { sessionId: string } | { resume: string };
  /** Without it, only the summary is printed. */
  isRecorded: boolean;
  /** How to stop the turn once its tool runs. */
  stopWith?: "interrupt" | "abort";
};

/** What one exchange showed, printed as its summary. */
type Outcome = {
  scenario: string;
  messages: string[];
  result: { subtype: string; isError: boolean; details: string[] } | null;
  /** The error the SDK threw while it was read, if any. */
  threw: string | null;
  didTimeOut: boolean;
  /** Whether a tool gave a result that is not an error. */
  didToolRun: boolean;
  /** Null when the turn was not stopped. */
  stop: {
    wasToolRunning: boolean;
    interruptResponse: unknown;
    interruptError: string | null;
    needed5sAbort: boolean;
    messagesAfter: string[];
  } | null;
  sessionInfoBefore: boolean;
  sessionInfoAfter: boolean;
  sessionFileAfter: boolean;
};

/** The token to redact from everything printed or written; undefined until the owner's is read. */
let secretToken: string | undefined;

/** Prints one line of the summary, redacted like the recordings. */
function print(value: unknown): void {
  process.stdout.write(`${redact(JSON.stringify(value), secretToken)}\n`);
}

/** Names a message by its type, subtype and stream event. */
function describeMessage(message: SDKMessage): string {
  let description: string = message.type;
  if ("subtype" in message) {
    description = `${message.type}:${message.subtype}`;
  } else if (message.type === "stream_event") {
    description = `${message.type}:${message.event.type}`;
  }
  return description;
}

/** Writes each run of equal names once, with its length. */
function collapse(names: string[]): string[] {
  const runs: { name: string; count: number }[] = [];
  for (const name of names) {
    const last = runs.at(-1);
    if (last?.name === name) {
      last.count += 1;
    } else {
      runs.push({ name, count: 1 });
    }
  }
  return runs.map((run) => {
    let written = run.name;
    if (run.count > 1) {
      written = `${run.name} x${run.count}`;
    }
    return written;
  });
}

/** Tells whether the SDK knows the session, as the agent's driver will ask it. */
async function hasSessionInfo(id: string, folder: string): Promise<boolean> {
  const info = await getSessionInfo(id, { dir: folder });
  return info !== undefined;
}

/** Tells whether a transcript of the session is on disk, to check what getSessionInfo() says. */
function hasSessionFile(id: string, configDir: string): boolean {
  const files = readdirSync(configDir, { recursive: true, encoding: "utf8" });
  return files.some((file) => basename(file) === `${id}.jsonl`);
}

/** Runs one query() as the agent's driver will, records its messages and says what happened. */
async function runExchange(exchange: Exchange, token: string): Promise<Outcome> {
  const id = "resume" in exchange.session ? exchange.session.resume : exchange.session.sessionId;
  // getSessionInfo() runs in this process, not in Claude's: it reads this variable.
  process.env.CLAUDE_CONFIG_DIR = exchange.configDir;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDE_CODE_OAUTH_TOKEN: token,
    CLAUDE_CONFIG_DIR: exchange.configDir,
  };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;

  const sessionInfoBefore = await hasSessionInfo(id, exchange.folder);
  const recording = join(RECORDINGS_DIR, `${exchange.name}.jsonl`);
  // A recording left by an earlier run must not pass for this one's.
  if (exchange.isRecorded) {
    rmSync(recording, { force: true });
  }

  const { promise: inputClosed, resolve: closeInput } = Promise.withResolvers<undefined>();
  /** Gives the prompt, then keeps the input open until the result: interrupt() needs it. */
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    const message = { role: "user" as const, content: exchange.prompt };
    yield { type: "user", message, parent_tool_use_id: null };
    await inputClosed;
  }

  const abortController = new AbortController();
  const options: Options = {
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    settingSources: ["project"],
    systemPrompt: { type: "preset", preset: "claude_code" },
    disallowedTools: ["AskUserQuestion"],
    includePartialMessages: true,
    cwd: exchange.folder,
    env,
    abortController,
    ...exchange.session,
  };
  const exchangeQuery = query({ prompt: prompt(), options });

  const names: string[] = [];
  // Kept in memory until the whole exchange is checked for secrets cut over deltas.
  const rawLines: string[] = [];
  const pendingToolUses = new Set<string>();
  const timers: NodeJS.Timeout[] = [];
  let result: Outcome["result"] = null;
  let threw: string | null = null;
  let didTimeOut = false;
  let didToolRun = false;
  let isStopScheduled = false;
  let stop: Outcome["stop"] = null;
  let namesBeforeStop = 0;

  /** Stops the turn the way the exchange asks, and notes where in the stream it did. */
  async function stopTurn(): Promise<void> {
    namesBeforeStop = names.length;
    const stopped: NonNullable<Outcome["stop"]> = {
      wasToolRunning: pendingToolUses.size > 0,
      interruptResponse: null,
      interruptError: null,
      needed5sAbort: false,
      messagesAfter: [],
    };
    stop = stopped;
    if (exchange.stopWith === "abort") {
      abortController.abort();
    } else {
      const fallback = setTimeout(() => {
        stopped.needed5sAbort = true;
        abortController.abort();
      }, ABORT_AFTER_INTERRUPT_MS);
      timers.push(fallback);
      try {
        stopped.interruptResponse = (await exchangeQuery.interrupt()) ?? null;
      } catch (error) {
        stopped.interruptError = String(error);
      }
    }
  }

  const timeout = setTimeout(() => {
    didTimeOut = true;
    abortController.abort();
  }, EXCHANGE_TIMEOUT_MS);
  timers.push(timeout);

  try {
    for await (const message of exchangeQuery) {
      names.push(describeMessage(message));
      rawLines.push(JSON.stringify(message));
      if (message.type === "assistant") {
        for (const block of message.message.content) {
          if (block.type === "tool_use") {
            pendingToolUses.add(block.id);
            const shouldStop = exchange.stopWith !== undefined && !isStopScheduled;
            if (shouldStop) {
              isStopScheduled = true;
              timers.push(setTimeout(() => void stopTurn(), STOP_AFTER_MS));
            }
          }
        }
      } else if (message.type === "user") {
        // Tool results come in a list of blocks; a typed message is a plain string.
        const { content } = message.message;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === "tool_result") {
              pendingToolUses.delete(block.tool_use_id);
              if (block.is_error !== true) {
                didToolRun = true;
              }
            }
          }
        }
      } else if (message.type === "result") {
        let details: string[];
        if (message.subtype === "success") {
          details = [message.result];
        } else {
          details = message.errors;
        }
        result = { subtype: message.subtype, isError: message.is_error, details };
        closeInput(undefined);
      }
    }
  } catch (error) {
    threw = String(error);
  } finally {
    closeInput(undefined);
    for (const timer of timers) {
      clearTimeout(timer);
    }
  }

  // TypeScript does not see that stopTurn() sets it.
  const stopped = stop as Outcome["stop"];
  if (stopped !== null) {
    stopped.messagesAfter = collapse(names.slice(namesBeforeStop));
  }
  const outcome: Outcome = {
    scenario: exchange.name,
    messages: collapse(names),
    result,
    threw,
    didTimeOut,
    didToolRun,
    stop: stopped,
    sessionInfoBefore,
    sessionInfoAfter: await hasSessionInfo(id, exchange.folder),
    sessionFileAfter: hasSessionFile(id, exchange.configDir),
  };
  print(outcome);
  if (exchange.isRecorded) {
    // redact() sees one line at a time, so it cannot remove a secret cut over several deltas.
    const isLeaking = splitsSecret(rawLines.join("\n"), secretToken);
    if (isLeaking) {
      expect(false, `${exchange.name}: a secret is cut over its deltas, nothing is written`);
    } else {
      const written = rawLines.map((line) => `${redact(line, secretToken)}\n`);
      writeFileSync(recording, written.join(""));
    }
  }
  return outcome;
}

/** Fails the run, after it ends, when a scenario did not show what it should. */
function expect(isExpected: boolean, scenario: string): void {
  if (!isExpected) {
    print({ unexpected: scenario });
    process.exitCode = EXIT_CODE_UNEXPECTED;
  }
}

/** Creates an empty temporary folder. */
function createFolder(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Records the turn that a wrong token gets, then tries to take its session id again. */
async function recordInvalidToken(configDir: string): Promise<void> {
  const id = randomUUID();
  const exchange: Exchange = {
    name: INVALID_TOKEN_MODE,
    prompt: TEXT_PROMPT,
    folder: createFolder("invalid-token-"),
    configDir,
    session: { sessionId: id },
    isRecorded: true,
  };
  const outcome = await runExchange(exchange, INVALID_TOKEN);
  expect(outcome.result?.isError === true, exchange.name);
  await runExchange(
    { ...exchange, name: "invalid-token-reuse-id", isRecorded: false },
    INVALID_TOKEN,
  );
}

/**
 * Stops a session's first turn during a tool, then tries to create the same session again (on a copy
 * of the disk, so that the next try sees it as the stop left it) and to resume it.
 */
async function recordStop(
  name: string,
  stopWith: "interrupt" | "abort",
  configDir: string,
  token: string,
): Promise<void> {
  const id = randomUUID();
  // Only the interrupted turn is replayed by tests; what follows abort() is read in its summary.
  const isRecorded = stopWith === "interrupt";
  const exchange: Exchange = {
    name,
    prompt: SLEEP_PROMPT,
    folder: createFolder(`${name}-`),
    configDir,
    session: { sessionId: id },
    isRecorded,
    stopWith,
  };
  const outcome = await runExchange(exchange, token);
  const wasStoppedCleanly =
    outcome.stop?.wasToolRunning === true &&
    !outcome.stop.needed5sAbort &&
    outcome.stop.interruptError === null &&
    !outcome.didTimeOut;
  expect(wasStoppedCleanly, name);

  const probe: Exchange = {
    name: `${name}-reuse-id`,
    prompt: PROBE_PROMPT,
    folder: exchange.folder,
    configDir: createFolder("claude-config-copy-"),
    session: { sessionId: id },
    isRecorded: false,
  };
  cpSync(configDir, probe.configDir, { recursive: true });
  await runExchange(probe, token);
  await runExchange(
    { ...probe, name: `${name}-then-resumed`, configDir, session: { resume: id } },
    token,
  );
}

/** Records every scenario that needs the owner's token. */
async function recordOwnerScenarios(configDir: string, token: string): Promise<void> {
  const textId = randomUUID();
  const text: Exchange = {
    name: "text",
    prompt: TEXT_PROMPT,
    folder: createFolder("text-"),
    configDir,
    session: { sessionId: textId },
    isRecorded: true,
  };
  const textOutcome = await runExchange(text, token);
  expect(textOutcome.result?.isError === false, text.name);

  const resumed: Exchange = {
    ...text,
    name: "resumed",
    prompt: RESUMED_PROMPT,
    session: { resume: textId },
  };
  const resumedOutcome = await runExchange(resumed, token);
  expect(resumedOutcome.result?.isError === false, resumed.name);

  await runExchange(
    { ...text, name: "text-reuse-id", prompt: PROBE_PROMPT, isRecorded: false },
    token,
  );

  const tool: Exchange = {
    ...text,
    name: "tool",
    prompt: TOOL_PROMPT,
    folder: createFolder("tool-"),
    session: { sessionId: randomUUID() },
  };
  const toolOutcome = await runExchange(tool, token);
  const didToolSucceed = toolOutcome.result?.isError === false && toolOutcome.didToolRun;
  expect(didToolSucceed, tool.name);

  await recordStop("stopped", "interrupt", configDir, token);
  await recordStop("aborted", "abort", configDir, token);
}

/** Reads which scenarios to run and the token they need, then runs them. */
async function main(): Promise<void> {
  const mode = process.argv[2];
  const ownerToken = process.env[TOKEN_VARIABLE];
  // Commands that Claude runs must not inherit it under this name.
  Reflect.deleteProperty(process.env, TOKEN_VARIABLE);

  if (!existsSync(CONTAINER_MARKER)) {
    throw new Error("Run this in its container only: Claude acts without asking (see README.md).");
  }
  const configDir = createFolder("claude-config-");
  const hasOwnerToken = ownerToken !== undefined && ownerToken !== "";
  const canRunOwnerScenarios = mode === OWNER_MODE && hasOwnerToken;
  if (mode === INVALID_TOKEN_MODE) {
    await recordInvalidToken(configDir);
  } else if (canRunOwnerScenarios) {
    secretToken = ownerToken;
    await recordOwnerScenarios(configDir, ownerToken);
  } else {
    throw new Error(
      `Give "${INVALID_TOKEN_MODE}", or "${OWNER_MODE}" with ${TOKEN_VARIABLE} set (see README.md).`,
    );
  }
}

try {
  await main();
} catch (error) {
  print({ error: String(error) });
  process.exitCode = EXIT_CODE_UNEXPECTED;
}
