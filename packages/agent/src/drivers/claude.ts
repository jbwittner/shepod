import type * as ClaudeSdk from "@anthropic-ai/claude-agent-sdk";
import { type AgentEvent, AgentEventKind, isFinalEvent } from "@jbwittner/shepod-common";

import type { AgentDriver, DriverTurn } from "../turns/agent-driver.ts";
import { ClaudeAnswer } from "./claude-answer.ts";
import { listComponents, missingComponents } from "./claude-components.ts";
import { claudeEnvironment } from "./claude-environment.ts";
import { START_FAILURE_PREFIX } from "./claude-messages.ts";
import { profileOptions } from "./claude-profile.ts";
import { askUser, disallowedTools } from "./claude-questions.ts";

/**
 * Longest wait for Claude to end by itself, once interrupted or once it gave its result, before its
 * process is killed. Shorter than the runner's limit, after which a driver is given up.
 */
const CLAUDE_END_TIMEOUT_MS = 5_000;

/** What the user reads when Claude Code ends without a result nor an error. */
const NO_RESULT_MESSAGE = "Claude Code ended without finishing its answer.";

/** Start of what the user reads when Claude Code left out a skill or a sub-agent; their names follow. */
const NOT_LOADED_MESSAGE = "Claude Code did not load a part of the profile";

/** What the driver needs: the owner's token, the environment to pass on, and the SDK. */
export type ClaudeDriverOptions = {
  token: string;
  /** The agent's own process.env: getSessionInfo() finds the sessions with it, and Claude's process must agree. */
  environment: NodeJS.ProcessEnv;
  /** Only what the driver uses, so that tests replace it. */
  sdk: Pick<typeof ClaudeSdk, "query" | "getSessionInfo">;
};

/** Runs turns with the Claude SDK, in a session that has the conversation's id. */
export class ClaudeDriver implements AgentDriver {
  readonly #options: ClaudeDriverOptions;

  /** A driver that starts nothing until its first turn. */
  constructor(options: ClaudeDriverOptions) {
    this.#options = options;
  }

  /**
   * Gives the events of the turn, exactly one of them final, and never throws. The final one comes
   * with Claude's result; the turn is over a little later, once Claude's process has ended.
   */
  async *runTurn(turn: DriverTurn, signal: AbortSignal): AsyncGenerator<AgentEvent> {
    const { token, environment, sdk } = this.#options;
    const { profile, ask } = turn;
    const canAsk = ask !== undefined;
    const answer = new ClaudeAnswer(token);
    const abortController = new AbortController();
    const input = Promise.withResolvers<undefined>();
    let query: ClaudeSdk.Query | undefined;
    let timer: NodeJS.Timeout | undefined;
    let hasClaudeStarted = false;
    let hasFinalEvent = false;
    let failure = NO_RESULT_MESSAGE;

    /** Kills Claude's process if it is still there in 5 s; asking again gives it no more time. */
    function limitTime(): void {
      if (timer === undefined) {
        timer = setTimeout(() => {
          abortController.abort();
        }, CLAUDE_END_TIMEOUT_MS);
      }
    }

    /** Asks Claude to interrupt the turn, unless it has just ended. */
    function stop(): void {
      if (!hasFinalEvent) {
        limitTime();
        query?.interrupt().catch(() => {
          // Claude cannot be interrupted, or has just ended: the time limit ends the turn anyway.
        });
      }
    }

    try {
      const session = await sdk.getSessionInfo(turn.conversationId, { dir: turn.folder });
      if (turn.hasHistory && session === undefined) {
        yield { kind: AgentEventKind.contextLost };
      }
      if (!signal.aborted) {
        const options: ClaudeSdk.Options = {
          ...profileOptions(profile, turn.model, turn.folder, canAsk),
          // The agent's container is the boundary: nobody could answer a permission request.
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
          disallowedTools: disallowedTools(canAsk),
          includePartialMessages: true,
          cwd: turn.folder,
          env: claudeEnvironment(environment, token),
          abortController,
        };
        if (ask !== undefined) {
          // Called although the permissions are bypassed: for a question, and a few dangerous commands.
          options.canUseTool = askUser(ask, token);
        }
        // A session exists even after a first turn that was stopped: its id is then refused as new.
        if (session === undefined) {
          options.sessionId = turn.conversationId;
        } else {
          options.resume = turn.conversationId;
        }
        signal.addEventListener("abort", stop, { once: true });
        let installed: string[] = [];
        if (profile !== undefined) {
          // Before Claude starts: a new version may be installed while it does.
          installed = listComponents(profile.folder);
        }
        query = sdk.query({ prompt: givePrompt(turn.text, input.promise), options });
        for await (const message of query) {
          hasClaudeStarted = true;
          const isStart = message.type === "system" && message.subtype === "init";
          if (isStart && profile !== undefined) {
            const missing = missingComponents(installed, profile.folder, message);
            if (missing.length > 0) {
              throw new Error(`${NOT_LOADED_MESSAGE}: ${missing.join(", ")}.`);
            }
          }
          if (!hasFinalEvent) {
            for (const event of answer.read(message)) {
              if (isFinalEvent(event)) {
                // Claude ends once its input is closed, after it has saved the session.
                hasFinalEvent = true;
                input.resolve(undefined);
                limitTime();
              }
              yield asStopped(event, signal);
            }
          }
        }
      }
    } catch (error: unknown) {
      // After an error result the SDK throws again; the final event has then been given.
      failure = describeError(error);
      if (!hasClaudeStarted) {
        failure = `${START_FAILURE_PREFIX}${failure}`;
      }
    } finally {
      // Also when nobody reads the turn any more: leaving the loop above closes the query.
      signal.removeEventListener("abort", stop);
      clearTimeout(timer);
      input.resolve(undefined);
      query?.close();
    }

    if (!hasFinalEvent) {
      const event: AgentEvent = { kind: AgentEventKind.failed, message: failure };
      yield* answer.end(asStopped(event, signal));
    }
  }

  /** Does nothing: each turn has its own process, which ends with it, and the runner stops them all. */
  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** Claude's input: the user's message, then nothing until the end, since interrupt() needs it open. */
async function* givePrompt(
  text: string,
  end: Promise<undefined>,
): AsyncGenerator<ClaudeSdk.SDKUserMessage> {
  yield { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null };
  await end;
}

/** The same event, but a turn that was asked to stop is stopped, never failed. */
function asStopped(event: AgentEvent, signal: AbortSignal): AgentEvent {
  let given = event;
  if (event.kind === AgentEventKind.failed && signal.aborted) {
    given = { kind: AgentEventKind.stopped };
  }
  return given;
}

/** The words of an error thrown by the SDK. */
function describeError(error: unknown): string {
  let description = String(error);
  if (error instanceof Error) {
    description = error.message;
  }
  return description;
}
