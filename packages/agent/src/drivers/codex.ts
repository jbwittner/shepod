import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";

import {
  type AgentEvent,
  AgentEventKind,
  type AgentModel,
  AgentProvider,
  DIGEST_ALGORITHM,
  type EffortValue,
  isModelOfAnother,
  log,
  ProfileFolder,
  unsupportedSetting,
  unsupportedSettingMessage,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import type { AgentDriver, DriverTurn } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import { waitAtMost } from "../turns/wait-at-most.ts";
import { CodexEvents } from "./codex-events.ts";
import { CodexNotification } from "./codex-notification.ts";
import { CodexMethod, CodexRequestError } from "./codex-rpc.ts";
import { RunningTurn } from "./codex-running-turn.ts";
import { CLOSING_MESSAGE, type CodexPass, type CodexSession } from "./codex-session.ts";
import { listSkillFiles, missingSkills, SkillsAnswerSchema } from "./codex-skills.ts";
import { codexSubagentSettings } from "./codex-subagent-files.ts";
import { type CodexThread, CodexThreads } from "./codex-threads.ts";
import { EventQueue } from "./event-queue.ts";
import { readInstructions } from "./instructions.ts";
import { whenAborted } from "./when-aborted.ts";

/** How long a turn waits for the former one of its conversation, which the runner may have given up. */
const FORMER_TURN_TIMEOUT_MS = 60_000;

/** What the user reads when the former turn did not end in time. */
const FORMER_TURN_MESSAGE =
  "The former turn of this conversation has not ended yet. Try again in a moment. If it lasts, restart the agent.";

/** How long a turn waits for the list of models, by which the effort of its profile is checked. */
const MODELS_TIMEOUT_MS = 30_000;

/** What the user reads when the effort of the profile cannot be checked. */
const MODELS_UNKNOWN_MESSAGE =
  "Codex could not read its models, which say whether the effort of the profile applies. Try again in a moment.";

/** Start of what the user reads when Codex left out a skill; their names follow. */
const NOT_LOADED_MESSAGE = "Codex did not load a part of the profile";

/** How Codex refuses a thread that it no longer has. Its code is that of any wrong request. */
const LOST_THREAD_WORDS = "no rollout found for thread id";

/** The instructions that a repository gives to Codex, which does not read them in an untrusted folder. */
const INSTRUCTIONS_FILE = "AGENTS.md";

/** What Codex says of a thread to leave that it does not have loaded. */
const NOT_LOADED_STATUS = "notLoaded";

/** How long Codex may take to unload a thread: it gives its programs 10 s to end. */
const UNLOAD_TIMEOUT_MS = 12_000;

/** What the user reads when Codex keeps a thread, whose new settings it would ignore. */
const STILL_LOADED_MESSAGE =
  "Codex still has the former sub-agents of this conversation. Try again in a moment.";

/** How long the deletion of a thread may take in all: the core asks again for one that failed. */
const DELETION_TIMEOUT_MS = 30_000;

/** Why a deletion failed when neither a turn, nor the login, nor Codex left it the time. */
const DELETION_TOO_LONG_MESSAGE = "Codex did not delete the thread in time.";

/** The answer to the request to leave a thread, and the notification that Codex unloaded one. */
const UnsubscribeAnswerSchema = z.object({ status: z.string() });
const ClosedThreadSchema = z.object({ threadId: z.string() });

/** The answer to the start of a thread, or to its resumption. */
const ThreadAnswerSchema = z.object({ thread: z.object({ id: z.string().min(1) }) });

/** What the driver needs. */
export type CodexDriverOptions = {
  /** Its owner starts it, and closes it after the driver. */
  session: CodexSession;
  /** The agent's disk, which keeps the thread of each conversation. */
  home: string;
  /** The other tokens of the agent, which no event may show, beside those of the login. */
  otherTokens: readonly string[];
};

/** Runs turns with Codex: each conversation has a thread in the only Codex of the agent. */
export class CodexDriver implements AgentDriver {
  readonly #session: CodexSession;
  readonly #threads: CodexThreads;
  readonly #otherTokens: readonly string[];
  /** One for each turn that is not over; aborted to stop it. */
  readonly #stops = new Set<AbortController>();
  /** What close() waits for: each turn until its final event, but not until Codex ended it. */
  readonly #runs = new Set<Promise<unknown>>();
  /** The last turn of each conversation: resolves once Codex runs neither it nor any before it. */
  readonly #lastTurns = new Map<string, Promise<void>>();
  /** The conversations of which a message waited for the former turn: logged once for each wait. */
  readonly #blocked = new Set<string>();
  /** The sub-agents that each thread was opened with, as JSON; none for one that Codex has not loaded. */
  readonly #offeredSubagents = new Map<string, string>();
  #isClosed = false;

  /** A driver that asks Codex for nothing until its first turn. */
  constructor({ session, home, otherTokens }: CodexDriverOptions) {
    this.#session = session;
    this.#otherTokens = otherTokens;
    this.#threads = new CodexThreads(home);
  }

  /**
   * Gives the events of the turn, exactly one of them final, and never throws. Asked to stop, or read
   * no more, the turn goes on until Codex has ended it, even if the runner gave it up.
   */
  async *runTurn(turn: DriverTurn, signal: AbortSignal): AsyncGenerator<AgentEvent> {
    const { conversationId } = turn;
    const stop = new AbortController();
    const queue = new EventQueue();

    /** Passes on the runner's request to stop. */
    function onAbort(): void {
      stop.abort();
    }

    signal.addEventListener("abort", onAbort);
    if (signal.aborted) {
      onAbort();
    }
    this.#stops.add(stop);
    const formerTurn = this.#lastTurns.get(conversationId) ?? Promise.resolve();
    const isNewlyBlocked =
      this.#lastTurns.has(conversationId) && !this.#blocked.has(conversationId);
    if (isNewlyBlocked) {
      this.#blocked.add(conversationId);
      // Never freed by force: Codex would add the next message to the former turn.
      log("warn", "a former turn of codex has not ended: the next messages wait for it", {
        conversationId,
      });
    }
    // Not in this generator, which stops at a yield once nobody reads: the end would be cut.
    const run = this.#run(turn, formerTurn, stop.signal, queue);
    this.#runs.add(run);
    const over = run.then((running) => running?.waitUntilOver());
    const lastTurn = Promise.all([formerTurn, over]).then(() => {
      if (this.#lastTurns.get(conversationId) === lastTurn) {
        this.#lastTurns.delete(conversationId);
        this.#blocked.delete(conversationId);
      }
    });
    this.#lastTurns.set(conversationId, lastTurn);
    try {
      yield* queue.read();
    } finally {
      signal.removeEventListener("abort", onAbort);
      stop.abort();
      await run;
      this.#stops.delete(stop);
      this.#runs.delete(run);
    }
  }

  /**
   * Stops the turns in progress, waits for their final events, and runs none afterwards. The session
   * stays open: closing it ends the turns that Codex did not end.
   */
  async close(): Promise<void> {
    this.#isClosed = true;
    for (const stop of this.#stops) {
      stop.abort();
    }
    await Promise.all(this.#runs);
  }

  /**
   * Deletes the thread of this conversation, and those of its sub-agents, once Codex runs no turn of
   * it. Rejects, and keeps the name of the thread, when Codex cannot do it in time.
   */
  async deleteSession(conversationId: string): Promise<void> {
    const thread = this.#threads.read(conversationId);
    if (thread !== undefined) {
      const { threadId } = thread;
      const limit = new AbortController();
      const timer = setTimeout(() => {
        limit.abort(new Error(DELETION_TOO_LONG_MESSAGE));
      }, DELETION_TIMEOUT_MS);
      try {
        const formerTurn = this.#lastTurns.get(conversationId) ?? Promise.resolve();
        await Promise.race([formerTurn, whenAborted(limit.signal)]);
        limit.signal.throwIfAborted();
        await this.#deleteThread(threadId, limit.signal);
      } finally {
        clearTimeout(timer);
      }
      this.#offeredSubagents.delete(threadId);
    }
    // Even when no thread was read: its file may be broken.
    this.#threads.delete(conversationId);
  }

  /** Has Codex delete this thread, unless it no longer has it; rejects when it refuses or takes too long. */
  async #deleteThread(threadId: string, limit: AbortSignal): Promise<void> {
    const pass = await this.#session.enter(limit);
    try {
      const deletion = pass.client.request(CodexMethod.deleteThread, { threadId });
      await Promise.race([deletion, whenAborted(limit)]);
      limit.throwIfAborted();
    } catch (error: unknown) {
      if (!isThreadLost(error)) {
        throw error;
      }
    } finally {
      pass.leave();
    }
  }

  /**
   * Runs the whole turn, and puts its events in the queue, which it ends. Never rejects; gives what
   * Codex may still run, undefined when the turn did not reach it.
   */
  async #run(
    turn: DriverTurn,
    formerTurn: Promise<void>,
    stop: AbortSignal,
    queue: EventQueue,
  ): Promise<RunningTurn | undefined> {
    const session = this.#session;
    const events = new CodexEvents(
      () => [...session.tokens(), ...this.#otherTokens],
      turn.profile?.settings.maxTurns,
    );
    let pass: CodexPass | undefined;
    let running: RunningTurn | undefined;
    let lastEvents: AgentEvent[];
    try {
      this.#refuseWrongTurn(turn);
      const hasFormerEnded = await waitAtMost(
        Promise.race([formerTurn, whenAborted(stop)]),
        FORMER_TURN_TIMEOUT_MS,
      );
      stop.throwIfAborted();
      if (!hasFormerEnded) {
        throw new Error(FORMER_TURN_MESSAGE);
      }
      pass = await session.enter(stop);
      if (turn.profile !== undefined) {
        const reading = Promise.race([session.readModels(), whenAborted(stop)]);
        await waitAtMost(reading, MODELS_TIMEOUT_MS);
        stop.throwIfAborted();
      }
      refuseWrongEffort(turn, session.models());
      running = new RunningTurn(turn, session, pass, events, stop, queue);
      await loadSkills(turn, running);
      const threadId = await this.#openThread(turn, stop, pass, running);
      lastEvents = await running.converse(threadId);
    } catch (error: unknown) {
      let final: AgentEvent = { kind: AgentEventKind.stopped };
      if (!stop.aborted) {
        final = { kind: AgentEventKind.failed, message: describeError(error).message };
      }
      lastEvents = events.end(final);
    } finally {
      pass?.leave();
    }
    queue.push(lastEvents);
    queue.end();
    return running;
  }

  /** Throws what the user must read when this turn cannot run, whatever Codex would say. */
  #refuseWrongTurn({ model, profile }: DriverTurn): void {
    if (this.#isClosed) {
      throw new Error(CLOSING_MESSAGE);
    }
    if (isModelOfAnother(AgentProvider.codex, model)) {
      throw new Error(`The model ${model} is not a model of Codex.`);
    }
    if (profile !== undefined) {
      const { settings, soul, subagents } = profile;
      // The skills are not in the turn: the profile's owner refuses them.
      const configuration = { settings, soul, subagents: [...subagents], files: [] };
      const setting = unsupportedSetting(AgentProvider.codex, configuration);
      if (setting !== undefined) {
        throw new Error(unsupportedSettingMessage(setting));
      }
    }
  }

  /**
   * Resumes the thread of the conversation, or starts one, and gives it the instructions of the folder
   * that it does not have yet. Gives its id; throws when Codex refuses, which keeps the known thread.
   */
  async #openThread(
    turn: DriverTurn,
    stop: AbortSignal,
    pass: CodexPass,
    running: RunningTurn,
  ): Promise<string> {
    const { conversationId, folder, model, hasHistory, profile } = turn;
    const subagents = profile?.subagents ?? [];
    const offeredSubagents = JSON.stringify(subagents);
    const settings = {
      cwd: folder,
      model,
      approvalPolicy: "never",
      // The agent's container is the boundary: Codex's own sandbox does not work in it.
      sandbox: "danger-full-access",
      // This exact folder, each time: otherwise its settings could start a program.
      config: {
        projects: { [folder]: { trust_level: "untrusted" } },
        ...codexSubagentSettings(profile?.folder ?? "", subagents),
      },
    };
    let thread = this.#threads.read(conversationId);
    if (thread !== undefined) {
      const { threadId } = thread;
      const params = { threadId, excludeTurns: true, ...settings };
      const formerSubagents = this.#offeredSubagents.get(threadId);
      if (formerSubagents !== undefined && formerSubagents !== offeredSubagents) {
        await unloadThread(threadId, stop, pass, running);
      }
      // Outside the try: this failure says nothing of the thread.
      pass.restoreSettings(profile);
      try {
        await running.ask(CodexMethod.resumeThread, params, ThreadAnswerSchema);
      } catch (error: unknown) {
        if (!isThreadLost(error)) {
          throw error;
        }
        thread = undefined;
      }
    }
    if (thread === undefined) {
      if (hasHistory) {
        running.give([{ kind: AgentEventKind.contextLost }]);
      }
      // Again after a resumption in vain: a command of another turn may have changed them since.
      pass.restoreSettings(profile);
      const answer = await running.ask(CodexMethod.startThread, settings, ThreadAnswerSchema);
      thread = { threadId: answer.thread.id };
      // Now, so that the thread is found again even if this turn is stopped.
      this.#threads.write(conversationId, thread);
    }
    this.#offeredSubagents.set(thread.threadId, offeredSubagents);
    await this.#giveInstructions(turn, thread, running);
    return thread.threadId;
  }

  /** Gives the folder's AGENTS.md to this thread as a message of the user, unless it has the same already. */
  async #giveInstructions(
    { conversationId, folder }: DriverTurn,
    { threadId, instructionsDigest }: CodexThread,
    running: RunningTurn,
  ): Promise<void> {
    const text = readInstructions(folder, INSTRUCTIONS_FILE);
    const digest = createHash(DIGEST_ALGORITHM).update(text).digest("hex");
    if (text !== "" && digest !== instructionsDigest) {
      const items = [{ type: "message", role: "user", content: [{ type: "input_text", text }] }];
      await running.ask(CodexMethod.injectItems, { threadId, items }, z.unknown());
      this.#threads.write(conversationId, { threadId, instructionsDigest: digest });
    }
  }
}

/** Tells whether Codex refused a request because it no longer has the thread. */
function isThreadLost(error: unknown): boolean {
  return error instanceof CodexRequestError && error.message.includes(LOST_THREAD_WORDS);
}

/**
 * Has Codex offer the skills of the profile, and no other ones of Shepod: it keeps those of the turn
 * before, and forgets them when it restarts. Throws, with their names, when it did not load some.
 */
async function loadSkills({ folder, profile }: DriverTurn, running: RunningTurn): Promise<void> {
  let skillsFolder = "";
  let installed = new Map<string, string>();
  if (profile !== undefined) {
    skillsFolder = join(profile.folder, ProfileFolder.skills);
    // Before the requests: a new version may be installed meanwhile.
    installed = listSkillFiles(skillsFolder);
  }
  const extraRoots: string[] = [];
  if (installed.size > 0) {
    // The paths that Codex lists are then those of the files, even if the home is behind a link.
    extraRoots.push(realpathSync(skillsFolder));
  }
  await running.ask(CodexMethod.setSkillRoots, { extraRoots }, z.unknown());
  if (installed.size > 0) {
    const params = { cwds: [folder], forceReload: true };
    const answer = await running.ask(CodexMethod.listSkills, params, SkillsAnswerSchema);
    const missing = missingSkills(installed, skillsFolder, answer);
    if (missing.length > 0) {
      const names = missing.map((name) => `skill ${name}`).join(", ");
      throw new Error(`${NOT_LOADED_MESSAGE}: ${names}.`);
    }
  }
}

/**
 * Waits until Codex no longer has this thread loaded: until then, it would resume it with its former
 * settings, with only a warning in its own log. Throws when Codex keeps it; a stop ends the wait.
 */
async function unloadThread(
  threadId: string,
  stop: AbortSignal,
  pass: CodexPass,
  running: RunningTurn,
): Promise<void> {
  const closed = Promise.withResolvers<undefined>();
  // Before the request: the thread may be closed before its answer.
  const stopListening = pass.client.onNotification((method, params) => {
    const isClosed =
      method === CodexNotification.threadClosed &&
      ClosedThreadSchema.safeParse(params).data?.threadId === threadId;
    if (isClosed) {
      closed.resolve(undefined);
    }
  });
  try {
    const params = { threadId };
    const answer = await running.ask(
      CodexMethod.unsubscribeThread,
      params,
      UnsubscribeAnswerSchema,
    );
    if (answer.status !== NOT_LOADED_STATUS) {
      const end = Promise.race([closed.promise, pass.ended, whenAborted(stop)]);
      const isUnloaded = await waitAtMost(end, UNLOAD_TIMEOUT_MS);
      if (!isUnloaded) {
        throw new Error(STILL_LOADED_MESSAGE);
      }
    }
  } finally {
    stopListening();
  }
}

/**
 * Throws when the account's models say that this one, or that of a sub-agent, does not take its effort,
 * or are not known. A model that they do not list is left to Codex.
 */
function refuseWrongEffort({ model, profile }: DriverTurn, models: AgentModel[] | undefined): void {
  if (profile !== undefined && models === undefined) {
    throw new Error(MODELS_UNKNOWN_MESSAGE);
  }
  if (profile !== undefined) {
    const { settings, subagents } = profile;
    // Codex checks nothing: it would send this effort without a word.
    if (!takesEffort(models, model, settings.effort)) {
      throw new Error(`The model ${model} does not take the effort ${settings.effort}.`);
    }
    for (const subagent of subagents) {
      // What a sub-agent does not say comes from the turn.
      const ownModel = subagent.model ?? model;
      const effort = subagent.effort ?? settings.effort;
      if (!takesEffort(models, ownModel, effort)) {
        throw new Error(
          `The model ${ownModel} of the sub-agent ${subagent.name} does not take the effort ${effort}.`,
        );
      }
    }
  }
}

/** Tells whether this model takes this effort; true for one that is not listed. */
function takesEffort(
  models: AgentModel[] | undefined,
  model: string,
  effort: EffortValue,
): boolean {
  const listed = models?.find(({ name }) => name === model);
  return listed === undefined || listed.efforts.includes(effort);
}
