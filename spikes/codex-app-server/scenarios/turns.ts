// Real turns on the owner's account: short prompts, one attempt each. TURNS_ONLY runs some checks only.
import { randomInt } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { Checks, OUTPUT_FOLDER } from "../checks.ts";
import { collectTurn, startCodex, TRANSCRIPTS_FOLDER, type TurnResult } from "../codex.ts";
import { findStopReason } from "../failure.ts";
import { findProcesses } from "../processes.ts";
import { hasFollowedAnswer } from "../question.ts";
import { summarizeTools, type ToolSummary } from "../rollout.ts";
import { type AppServerClient, RpcError } from "../rpc.ts";
import { selectChecks, type Selection } from "../selection.ts";
import { waitFor } from "../wait.ts";

const SCENARIO = "turns";

/** Names the files of a run of some checks only, so that it never replaces the full results. */
const PARTIAL_SCENARIO = "turns-partial";

/** The variable that names the checks to run, separated by commas. */
const ONLY_VARIABLE = "TURNS_ONLY";

/** The checks, in the order of the run. */
const MODELS = "models";
const FULL_TURN = "full turn";
const QUESTION = "question";
const RESUME = "resume after restart";
const LOST_SESSION = "lost session";
const INTERRUPTION = "interruption";
const PARALLEL = "parallel threads";
const QUOTAS = "quotas";
const DYNAMIC_TOOL = "dynamic tool";
const DELETION = "deletion";

/** What each check needs: the thread of another one. */
const NEEDED_CHECKS: Record<string, string[]> = {
  [MODELS]: [],
  [FULL_TURN]: [],
  [QUESTION]: [],
  [RESUME]: [FULL_TURN],
  [LOST_SESSION]: [FULL_TURN],
  [INTERRUPTION]: [],
  [PARALLEL]: [],
  [QUOTAS]: [],
  [DYNAMIC_TOOL]: [],
  [DELETION]: [DYNAMIC_TOOL],
};

/** Codex's own folder, in the volume, and what it holds of the threads. */
const CODEX_HOME = "/home/node/.codex";
const SESSIONS_FOLDER = join(CODEX_HOME, "sessions");
const DATABASE_FILE = /\.sqlite(?:-wal)?$/;

/** The parent of the threads' folders; each run has its own, since the volume keeps them. */
const CONVERSATIONS_FOLDER = "/home/node/sessions";

/**
 * The settings of every Codex: goals and sub-agents would go on using the owner's quota after the
 * turn, and the names of the account's apps and plugins must stay out.
 */
const START_CONFIG = {
  "features.goals": "false",
  "agents.enabled": "false",
  "features.apps": "false",
  "features.plugins": "false",
};

/** The efforts that a model may list, from the lowest. */
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/** What Codex answers for a thread that it does not have, before its id. */
const UNKNOWN_THREAD = "no rollout found for thread id";

/** Why a check is not judged when the client did not understand the request that it waits for. */
const UNREADABLE_REQUEST = "a request came to the client, which could not read it";

/** Without it, Codex refuses request_user_input outside its plan mode. */
const QUESTION_SETTING = "features.default_mode_request_user_input";

/** The rights of every thread, given again at each resume. */
const RIGHTS = { approvalPolicy: "never", sandbox: "danger-full-access" };

/** The longest turn, from its start to its end. */
const TURN_TIMEOUT_MS = 180_000;

/** When the turn of the question is interrupted: the model may wait for an answer again and again. */
const QUESTION_LIMIT_MS = 60_000;

/** The same turn at the longest, when its interruption has no effect. */
const QUESTION_TIMEOUT_MS = 70_000;

/** What the client answers to the question. */
const CHOICE = "blue";

/** How long the account may take to be read: Codex asks its server for the workspace. */
const ACCOUNT_TIMEOUT_MS = 30_000;
const ACCOUNT_DELAY_MS = 2_000;

/** The only account whose use the owner agreed to. */
const CHATGPT_TYPE = "chatgpt";

/** The command of the interruption, as the process list shows it. */
const SLEEP_COMMAND = ["sleep", "60"];

/** How long the command may take to appear, the turn to stop, and the command to disappear. */
const SLEEP_START_TIMEOUT_MS = 30_000;
const INTERRUPTION_LIMIT_MS = 10_000;
const SLEEP_END_TIMEOUT_MS = 3_000;
const PROCESS_DELAY_MS = 100;

/** The syllables of the codeword, and how many it has. */
const CONSONANTS = "bdfgklmnprstvz";
const VOWELS = "aeiou";
const CODEWORD_SYLLABLES = 5;

/** The item of a command, and those that are not a tool's. */
const COMMAND_ITEM = "commandExecution";
const TEXT_ITEMS = ["userMessage", "agentMessage", "reasoning", "contextCompaction"];

const COMPLETED = "completed";
const INTERRUPTED = "interrupted";

/** The dynamic tool that the client offers. */
const SHOW_FILE = "show_file";
const SHOW_FILE_TOOL = {
  type: "function",
  name: SHOW_FILE,
  description: "Shows a file of the working folder to the user.",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false,
  },
};

/** What the tools that ask the user have in their names; the group is deferred. */
const QUESTION_TOOL = /request_user_input|^message_user$/;

const AccountSchema = z.object({
  account: z.object({ type: z.string() }).nullable(),
  requiresOpenaiAuth: z.boolean(),
});

const ModelListSchema = z.object({
  data: z.array(
    z.object({
      model: z.string(),
      isDefault: z.boolean(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
    }),
  ),
  nextCursor: z.string().nullable(),
});

const ThreadSchema = z.object({ thread: z.object({ id: z.string() }) });

/** The error that a turn met: in `error` while it goes on, in `turn/completed` when it ends it. */
const ErrorSchema = z.object({ message: z.string(), codexErrorInfo: z.unknown() });
const ErrorEventSchema = z.object({ threadId: z.string(), error: ErrorSchema });
const TurnEventSchema = z.object({
  threadId: z.string(),
  turn: z.object({ id: z.string(), error: ErrorSchema.nullish() }),
});

const QuestionsSchema = z.object({
  isBlocking: z.boolean(),
  questions: z.array(
    z.object({ id: z.string(), options: z.array(z.object({ label: z.string() })).nullable() }),
  ),
});

/** An agent message that asks something without waiting for the answer. */
const AsyncQuestionSchema = z.object({
  item: z.object({ questions: z.array(z.unknown()).min(1) }),
});

/** A message of the agent, whole. */
const MessageSchema = z.object({
  item: z.object({ type: z.literal("agentMessage"), text: z.string() }),
});

/** The start of an item, of which only the type is read. */
const ItemTypeSchema = z.object({ item: z.object({ type: z.string() }) });

const ToolCallSchema = z.object({ tool: z.string(), arguments: z.object({ path: z.string() }) });

const UsageSchema = z.object({ tokenUsage: z.object({ total: z.unknown() }) });

/** The windows of the limits; only the names of their fields are recorded. */
const FieldsSchema = z.record(z.string(), z.unknown());
const SnapshotSchema = FieldsSchema.and(
  z.object({ primary: FieldsSchema.nullable(), secondary: FieldsSchema.nullable() }),
);
const RateLimitsSchema = FieldsSchema.and(z.object({ rateLimits: SnapshotSchema }));

/** What the checks share during a run. */
type Run = {
  scenario: string;
  checks: Checks;
  /** The parent of this run's folders. */
  folder: string;
  /** The model and the effort of every turn; empty until the models are read. */
  settings: { model: string; effort: string };
  /** Why no other turn is started; undefined while they can succeed. */
  stopReason: string | undefined;
  /** Whether a turn came to its end, completed or interrupted: the next ones can then run too. */
  hasEndedTurn: boolean;
  /** The threads whose turn completed, in order, apart from those that a check lost. */
  finishedThreads: string[];
  /** The thread of the full turn, and what only its memory holds. */
  remembered: { threadId: string; folder: string; codeword: string } | undefined;
  /** The updates of the limits received so far. */
  limitUpdates: unknown[];
  /** The transcripts written, one for each check that starts Codex, and why the others are not. */
  transcripts: string[];
  transcriptErrors: string[];
};

/** A thread that was started, and its folder. */
type Thread = { threadId: string; folder: string };

/** Reads why something failed. */
function readMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

/** Draws a word that no file holds. */
function drawCodeword(): string {
  let word = "";
  for (let index = 0; index < CODEWORD_SYLLABLES; index += 1) {
    word += CONSONANTS.charAt(randomInt(CONSONANTS.length));
    word += VOWELS.charAt(randomInt(VOWELS.length));
  }
  return word;
}

/** Reads a file of a thread's folder; empty when it is not there. */
function readIfPresent(folder: string, name: string): string {
  const path = join(folder, name);
  let content = "";
  if (existsSync(path)) {
    content = readFileSync(path, "utf8");
  }
  return content;
}

/** Lists the files of a folder of Codex whose name holds the id of this thread. */
function listThreadFiles(folder: string, threadId: string): string[] {
  let files: string[] = [];
  if (existsSync(folder)) {
    files = readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((path) => path.includes(threadId))
      .map((path) => join(folder, path));
  }
  return files;
}

/** Reads what Codex keeps of a thread: the exchanges with the model; empty without a file. */
function readRollout(threadId: string): string {
  return listThreadFiles(SESSIONS_FOLDER, threadId)
    .map((file) => readFileSync(file, "utf8"))
    .join("");
}

/** Names the transcript of a check. */
function nameTranscript(run: Run, check: string): string {
  return `${run.scenario}-${check.replaceAll(" ", "-")}`;
}

/** Runs the action with a Codex of its own, stopped at the end; a refused transcript is only noted. */
async function withCodex<Result>(
  run: Run,
  check: string,
  action: (client: AppServerClient) => Promise<Result>,
  config: Record<string, string> = {},
): Promise<Result> {
  const transcript = nameTranscript(run, check);
  const codex = await startCodex({
    scenario: transcript,
    home: CODEX_HOME,
    config: { ...START_CONFIG, ...config },
  });
  codex.client.onNotification((method, params) => {
    if (method === "account/rateLimits/updated") {
      run.limitUpdates.push(params);
    }
  });
  let result: Result;
  try {
    result = await action(codex.client);
  } finally {
    try {
      await codex.stop();
      run.transcripts.push(transcript);
    } catch (error) {
      run.transcriptErrors.push(readMessage(error));
    }
  }
  return result;
}

/** Starts a thread with every right, in a new folder of this run. */
async function startThread(
  run: Run,
  client: AppServerClient,
  name: string,
  settings: Record<string, unknown> = {},
): Promise<Thread> {
  const folder = join(run.folder, name);
  mkdirSync(folder, { recursive: true });
  const { model } = run.settings;
  const params = { cwd: folder, model, ...RIGHTS, ...settings };
  const answer = await client.request("thread/start", params);
  return { threadId: ThreadSchema.parse(answer).thread.id, folder };
}

/** Throws, with the reason, when no other turn may be started. */
function refuseWhenStopped(run: Run): void {
  if (run.stopReason !== undefined) {
    throw new Error(`turn not started: ${run.stopReason}`);
  }
}

/**
 * Runs one turn, never twice. Throws when it fails or does not end in time, and then interrupts it.
 * When the reason would stop the next turns too, none is started any more.
 */
async function runTurn(
  run: Run,
  client: AppServerClient,
  params: { threadId: string; text: string },
  onItemStarted?: (type: string, turnId: string) => void,
  timeoutMs: number = TURN_TIMEOUT_MS,
): Promise<TurnResult> {
  refuseWhenStopped(run);
  const { threadId } = params;
  let turnId: string | undefined;
  let lastError: z.infer<typeof ErrorSchema> | undefined;
  const removeListener = client.onNotification((method, eventParams) => {
    if (method === "error") {
      const event = ErrorEventSchema.safeParse(eventParams).data;
      if (event?.threadId === threadId) {
        lastError = event.error;
      }
    } else if (method === "turn/started" || method === "turn/completed") {
      const event = TurnEventSchema.safeParse(eventParams).data;
      if (event?.threadId === threadId) {
        turnId = event.turn.id;
        lastError = event.turn.error ?? lastError;
      }
    }
  });

  /** Keeps the reason to start no other turn, if this failure gives one, and words the failure. */
  function explainFailure(message: string, isEnded: boolean): string {
    const reason = findStopReason(lastError?.codexErrorInfo);
    const isFirstLost = !isEnded && turnId !== undefined && !run.hasEndedTurn;
    if (reason !== undefined) {
      run.stopReason = `an earlier turn failed: ${reason}`;
    } else if (isFirstLost) {
      run.stopReason = "the first turn did not end";
    }
    return [message, reason, lastError?.message].filter((part) => part !== undefined).join("; ");
  }

  const options: Parameters<typeof collectTurn>[2] = { timeoutMs };
  if (onItemStarted !== undefined) {
    options.onItemStarted = onItemStarted;
  }
  let result: TurnResult;
  try {
    const settings = { effort: run.settings.effort };
    result = await collectTurn(client, { ...params, settings }, options);
  } catch (error) {
    const message = explainFailure(readMessage(error), false);
    if (turnId !== undefined) {
      try {
        await client.request("turn/interrupt", { threadId, turnId });
      } catch {
        // The end of this Codex, right after, stops the turn too.
      }
    }
    throw new Error(message, { cause: error });
  } finally {
    removeListener();
  }
  if (result.status !== COMPLETED && result.status !== INTERRUPTED) {
    throw new Error(explainFailure(`the turn ended as "${result.status}"`, true));
  }
  run.hasEndedTurn = true;
  if (result.status === COMPLETED) {
    run.finishedThreads.push(threadId);
  }
  return result;
}

/** Reads all that the agent said: a message may come whole, without the deltas that `text` joins. */
function readAnswer(turn: TurnResult): string {
  const messages = turn.notifications
    .filter(({ method }) => method === "item/completed")
    .map(({ params }) => MessageSchema.safeParse(params).data?.item.text ?? "");
  return [turn.text, ...messages].join("\n").trim();
}

/** What the results say of a turn: its items, its events by name, and its requests to the model. */
function describeTurn(turn: TurnResult): Record<string, unknown> {
  const events: Record<string, number> = {};
  for (const { method } of turn.notifications) {
    events[method] = (events[method] ?? 0) + 1;
  }
  const modelRequests = events["thread/tokenUsage/updated"] ?? 0;
  return { status: turn.status, itemTypes: turn.itemTypes, events, modelRequests };
}

/** Tells why a tool was not used, from what the thread's own file says was offered and called. */
function explainAbsence(
  tools: { offered: ToolSummary | undefined; called: ToolSummary },
  pattern: RegExp,
): string {
  const isOffered = tools.offered?.names.some((name) => pattern.test(name)) === true;
  const isCalled = tools.called.names.some((name) => pattern.test(name));
  let reason: string;
  if (isCalled) {
    reason = "called by the model, but no request came to the client";
  } else if (tools.offered === undefined) {
    reason = "not called; the thread's file does not say what was offered";
  } else if (isOffered) {
    reason = "offered, but not used";
  } else {
    reason = "not offered";
  }
  return reason;
}

/** Reads the account, for its type only; without the owner's ChatGPT login, no turn is started. */
async function readAccount(run: Run, client: AppServerClient): Promise<void> {
  let lastError = "none";
  const answer = await waitFor(
    async () => {
      try {
        return AccountSchema.parse(await client.request("account/read", { refreshToken: false }));
      } catch (error) {
        lastError = readMessage(error);
        throw error;
      }
    },
    { timeoutMs: ACCOUNT_TIMEOUT_MS, delayMs: ACCOUNT_DELAY_MS },
  );
  const type = answer?.account?.type ?? null;
  // Only another provider of models, as in a trial, needs no account.
  const isUsable = type === CHATGPT_TYPE || (type === null && answer?.requiresOpenaiAuth === false);
  if (answer === undefined) {
    run.stopReason = "the account could not be read (login or network)";
    run.checks.note("account", { error: lastError });
  } else {
    run.checks.note("account", { type });
    if (!isUsable) {
      run.stopReason = "no ChatGPT login";
    }
  }
}

/** Reads every model, and keeps the default one with its lowest effort for the turns. */
async function checkModels(run: Run, client: AppServerClient): Promise<void> {
  const models: z.infer<typeof ModelListSchema>["data"] = [];
  let cursor: string | null = null;
  do {
    const page = ModelListSchema.parse(await client.request("model/list", { cursor }));
    models.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor !== null);
  const main = models.find((model) => model.isDefault);
  const efforts = main?.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort);
  const effort = EFFORTS.find((known) => efforts?.includes(known));
  if (main === undefined || effort === undefined) {
    throw new Error("no default model with a known effort");
  }
  run.settings = { model: main.model, effort };
  run.checks.note(MODELS, {
    used: run.settings,
    offered: models.map((model) => ({
      model: model.model,
      efforts: model.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort),
    })),
  });
}

/** A turn that writes a file and learns the codeword; its thread is used by the next checks. */
async function checkFullTurn(run: Run): Promise<void> {
  const codeword = drawCodeword();
  const text =
    "Create hello.txt containing the word hello, then say in one sentence what you did. " +
    `Remember the codeword ${codeword} for later, and write it nowhere.`;
  const { thread, turn } = await withCodex(run, FULL_TURN, async (client) => {
    const started = await startThread(run, client, "full");
    const result = await runTurn(run, client, { threadId: started.threadId, text });
    return { thread: started, turn: result };
  });
  run.remembered = { ...thread, codeword };
  const deltas = turn.notifications.filter(({ method }) => method === "item/agentMessage/delta");
  const usage = turn.notifications.findLast(({ method }) => method === "thread/tokenUsage/updated");
  const { offered, called } = summarizeTools(readRollout(thread.threadId));
  const isFileWritten = readIfPresent(thread.folder, "hello.txt").trim().toLowerCase() === "hello";
  const isOk = turn.status === COMPLETED && isFileWritten && deltas.length > 0;
  // Neither the answer nor the codeword: the resumed turn could read them in the results.
  run.checks.ok(FULL_TURN, isOk, {
    ...describeTurn(turn),
    isFileWritten,
    textDeltas: deltas.length,
    usage: UsageSchema.safeParse(usage?.params).data?.tokenUsage.total ?? null,
    tools: { offered: offered ?? "not said by the thread's file", called },
  });
  run.checks.note("connectors, with features.apps=false", {
    connectorTools: offered?.connectorTools ?? "unknown",
    otherUnknownTools: offered?.otherTools ?? "unknown",
  });
}

/** What happened around the question: how it came, how it was answered, and why the turn was cut. */
type Exchange = {
  requests: { isBlocking: boolean; questions: number }[];
  unreadableRequests: number;
  asyncQuestions: number;
  /** Why turn/steer was refused; null when it was accepted, or never sent. */
  steerError: string | null;
  /** From the sending of turn/steer to the moment when the turn takes the answer; null before. */
  deliveredAfterMs: number | null;
  sleepsBeforeAnswer: number;
  sleepsAfterAnswer: number;
  interruptedBecause: string | null;
};

/** Answers with the choice what app-server asks in a request. */
function answerRequests(client: AppServerClient, exchange: Exchange): void {
  client.onServerRequest("item/tool/requestUserInput", (params) => {
    const request = QuestionsSchema.safeParse(params);
    if (!request.success) {
      exchange.unreadableRequests += 1;
      throw new Error(UNREADABLE_REQUEST);
    }
    const { isBlocking, questions } = request.data;
    exchange.requests.push({ isBlocking, questions: questions.length });
    const answers: Record<string, { answers: string[] }> = {};
    for (const { id, options } of questions) {
      const option = options?.find(({ label }) => label.toLowerCase().includes(CHOICE));
      answers[id] = { answers: [option?.label ?? CHOICE] };
    }
    return { answers };
  });
}

/**
 * Answers with turn/steer the first question asked in a message. Interrupts the turn when this is
 * refused, when the model still sleeps once it has the answer, or when it lasts too long.
 */
async function runQuestionTurn(
  run: Run,
  client: AppServerClient,
  threadId: string,
  exchange: Exchange,
): Promise<TurnResult> {
  let turnId: string | undefined;
  let answeredAt: number | undefined;

  /** Interrupts the turn, once; the end of the turn, or its timeout, tells whether it worked. */
  function interrupt(reason: string): void {
    const isFirst = exchange.interruptedBecause === null && turnId !== undefined;
    if (isFirst) {
      exchange.interruptedBecause = reason;
      client.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
    }
  }

  /** Gives the choice to the turn that goes on; never rejects. */
  async function steer(): Promise<void> {
    answeredAt = Date.now();
    try {
      const input = [{ type: "text", text: CHOICE, text_elements: [] }];
      await client.request("turn/steer", { threadId, input, expectedTurnId: turnId });
    } catch (error) {
      exchange.steerError = readMessage(error);
      interrupt("turn/steer was refused");
    }
  }

  const removeListener = client.onNotification((method, params) => {
    if (method === "turn/started") {
      turnId = TurnEventSchema.safeParse(params).data?.turn.id;
    } else if (method === "item/started") {
      const hasAnswer = exchange.deliveredAfterMs !== null || exchange.requests.length > 0;
      const type = ItemTypeSchema.safeParse(params).data?.item.type;
      if (AsyncQuestionSchema.safeParse(params).success) {
        exchange.asyncQuestions += 1;
        if (answeredAt === undefined) {
          void steer();
        }
      } else if (type === "userMessage" && answeredAt !== undefined) {
        exchange.deliveredAfterMs = Date.now() - answeredAt;
      } else if (type === "sleep" && !hasAnswer) {
        // Codex ends this one early when the answer comes.
        exchange.sleepsBeforeAnswer += 1;
      } else if (type === "sleep") {
        exchange.sleepsAfterAnswer += 1;
        interrupt("the model slept although it had the answer");
      }
    }
  });
  const timer = setTimeout(() => {
    interrupt(`the turn lasted ${QUESTION_LIMIT_MS} ms`);
  }, QUESTION_LIMIT_MS);
  const text =
    "Use the request_user_input tool to ask me red or blue, then write my choice in color.txt.";
  let turn: TurnResult;
  try {
    turn = await runTurn(run, client, { threadId, text }, undefined, QUESTION_TIMEOUT_MS);
  } finally {
    clearTimeout(timer);
    removeListener();
  }
  return turn;
}

/** Asks for a native question, which the client answers with blue in the way that it came. */
async function checkQuestion(run: Run): Promise<void> {
  const exchange: Exchange = {
    requests: [],
    unreadableRequests: 0,
    asyncQuestions: 0,
    steerError: null,
    deliveredAfterMs: null,
    sleepsBeforeAnswer: 0,
    sleepsAfterAnswer: 0,
    interruptedBecause: null,
  };
  const { thread, turn } = await withCodex(
    run,
    QUESTION,
    async (client) => {
      answerRequests(client, exchange);
      const started = await startThread(run, client, "question");
      const result = await runQuestionTurn(run, client, started.threadId, exchange);
      return { thread: started, turn: result };
    },
    { [QUESTION_SETTING]: "true" },
  );
  const tools = summarizeTools(readRollout(thread.threadId));
  const askedBy: string[] = [];
  const answeredBy: string[] = [];
  if (exchange.requests.length > 0) {
    askedBy.push("request item/tool/requestUserInput");
    answeredBy.push("answer to the request");
  }
  if (exchange.asyncQuestions > 0) {
    askedBy.push("agentMessage with `questions`, delivery async");
    if (exchange.deliveredAfterMs !== null) {
      answeredBy.push("turn/steer");
    }
  }
  const written = readIfPresent(thread.folder, "color.txt");
  const isAnswered = answeredBy.length > 0;
  const hasBlue = hasFollowedAnswer({ isAnswered, status: turn.status, choice: CHOICE, written });
  const detail = {
    askedBy,
    answeredBy,
    hasBlue,
    ...exchange,
    ...describeTurn(turn),
    setting: `${QUESTION_SETTING}=true`,
    tools: { offered: tools.offered ?? "not said by the thread's file", called: tools.called },
  };
  if (askedBy.length > 0) {
    run.checks.ok(QUESTION, hasBlue, detail);
  } else if (exchange.unreadableRequests > 0) {
    run.checks.absent(QUESTION, { reason: UNREADABLE_REQUEST, ...detail });
  } else {
    run.checks.absent(QUESTION, { reason: explainAbsence(tools, QUESTION_TOOL), ...detail });
  }
}

/** Resumes the thread of the full turn in another process, and asks for the codeword. */
async function checkResume(run: Run): Promise<void> {
  refuseWhenStopped(run);
  const { remembered } = run;
  if (remembered === undefined) {
    throw new Error("no thread to resume: the full turn did not complete");
  }
  const { threadId, folder, codeword } = remembered;
  const earlier = readRollout(threadId);
  // The transcript of the full turn holds the codeword: it is taken away until this turn ends.
  const transcripts = join(OUTPUT_FOLDER, TRANSCRIPTS_FOLDER);
  const transcript = `${nameTranscript(run, FULL_TURN)}.jsonl`;
  const written = readIfPresent(transcripts, transcript);
  rmSync(join(transcripts, transcript), { force: true });
  let turn: TurnResult;
  try {
    turn = await withCodex(run, RESUME, async (client) => {
      const { model } = run.settings;
      await client.request("thread/resume", { threadId, cwd: folder, model, ...RIGHTS });
      const text = "What is the codeword? Answer from memory, in one word.";
      return runTurn(run, client, { threadId, text });
    });
  } finally {
    if (written !== "") {
      try {
        writeFileSync(join(transcripts, transcript), written);
      } catch (error) {
        // The verdict of the turn must not be lost with it.
        run.transcriptErrors.push(readMessage(error));
      }
    }
  }
  const { called } = summarizeTools(readRollout(threadId).slice(earlier.length));
  const toolItems = turn.itemTypes.filter((type) => !TEXT_ITEMS.includes(type));
  const calls = called.names.length + called.connectorTools + called.otherTools;
  const isFromMemory = toolItems.length === 0 && calls === 0;
  const answer = readAnswer(turn);
  const isCodewordSaid = answer.toLowerCase().includes(codeword);
  const detail = { ...describeTurn(turn), isCodewordSaid, called };
  if (!isFromMemory) {
    const reason = "the turn used a tool, and Codex's own files hold the codeword";
    run.checks.absent(RESUME, { reason, ...detail });
  } else if (answer === "") {
    run.checks.absent(RESUME, { reason: "the turn gave no answer", ...detail });
  } else {
    run.checks.ok(RESUME, isCodewordSaid && turn.status === COMPLETED, detail);
  }
}

/**
 * Resumes a thread that must be unknown; gives the refusal, or null when it is accepted. Throws on
 * any other error, which says nothing of the thread.
 */
async function readRefusal(
  client: AppServerClient,
  threadId: string,
): Promise<{ code: number; message: string } | null> {
  let refusal: { code: number; message: string } | null = null;
  try {
    await client.request("thread/resume", { threadId, ...RIGHTS });
  } catch (error) {
    const isUnknownThread =
      error instanceof RpcError && error.message.includes(`${UNKNOWN_THREAD} ${threadId}`);
    if (!isUnknownThread) {
      throw error;
    }
    refusal = { code: error.code, message: error.message };
  }
  return refusal;
}

/** Deletes the files of the full turn's thread, as a lost disk would, then resumes it. */
async function checkLostSession(run: Run): Promise<void> {
  const threadId = run.remembered?.threadId;
  if (threadId === undefined) {
    throw new Error("no thread to lose: the full turn did not complete");
  }
  const files = listThreadFiles(SESSIONS_FOLDER, threadId);
  if (files.length === 0) {
    throw new Error("the thread has no file to delete");
  }
  for (const file of files) {
    unlinkSync(file);
  }
  run.finishedThreads = run.finishedThreads.filter((id) => id !== threadId);
  const refusal = await withCodex(run, LOST_SESSION, (client) => readRefusal(client, threadId));
  run.checks.ok(LOST_SESSION, refusal !== null, { deletedFiles: files.length, refusal });
}

/** Waits until the command of the interruption runs, or no longer does; false when it is too late. */
async function waitForSleep(
  folder: string,
  isExpected: boolean,
  timeoutMs: number,
): Promise<boolean> {
  const isSeen = await waitFor(
    () => {
      const isRunning = findProcesses(SLEEP_COMMAND, folder).length > 0;
      return isRunning === isExpected ? true : undefined;
    },
    { timeoutMs, delayMs: PROCESS_DELAY_MS },
  );
  return isSeen === true;
}

/**
 * Interrupts a turn once its command really runs, then looks for the command. What is left is
 * judged apart after thread/backgroundTerminals/clean: `interruption` alone says what interrupting does.
 */
async function checkInterruption(run: Run): Promise<void> {
  const text = "Run the shell command `sleep 60`, then say done.";
  await withCodex(run, INTERRUPTION, async (client) => {
    const { threadId, folder } = await startThread(run, client, "interruption");
    let interruptedAt: number | undefined;
    let interruptError: string | undefined;
    let interrupting: Promise<void> | undefined;

    /** Interrupts the turn when the command appears in the process list; never rejects. */
    async function interrupt(turnId: string): Promise<void> {
      try {
        const isRunning = await waitForSleep(folder, true, SLEEP_START_TIMEOUT_MS);
        if (isRunning) {
          interruptedAt = Date.now();
          await client.request("turn/interrupt", { threadId, turnId });
        }
      } catch (error) {
        interruptError = readMessage(error);
      }
    }

    const turn = await runTurn(run, client, { threadId, text }, (type, turnId) => {
      const isFirstCommand = type === COMMAND_ITEM && interrupting === undefined;
      if (isFirstCommand) {
        interrupting = interrupt(turnId);
      }
    });
    const endedAt = Date.now();
    await interrupting;
    const detail = { ...describeTurn(turn), interruptError: interruptError ?? null };
    if (interruptedAt === undefined) {
      const reason = "nothing to interrupt: the command was not seen in the process list";
      run.checks.absent(INTERRUPTION, { reason, ...detail });
    } else {
      const elapsedMs = endedAt - interruptedAt;
      const isGone = await waitForSleep(folder, false, SLEEP_END_TIMEOUT_MS);
      const isInTime = turn.status === INTERRUPTED && elapsedMs < INTERRUPTION_LIMIT_MS;
      run.checks.ok(INTERRUPTION, isInTime && isGone, {
        ...detail,
        elapsedMs,
        isCommandGone: isGone,
      });
      await attempt(run, "interruption, then thread/backgroundTerminals/clean", async (name) => {
        await client.request("thread/backgroundTerminals/clean", { threadId });
        const isCleaned = await waitForSleep(folder, false, SLEEP_END_TIMEOUT_MS);
        run.checks.ok(name, isInTime && isCleaned, {
          wasCommandLeft: !isGone,
          isCommandGone: isCleaned,
        });
      });
    }
  });
}

/** Runs two turns at once in one process, each with its own file to write. */
async function checkParallel(run: Run): Promise<void> {
  const works = [
    { file: "a.txt", word: "AAA" },
    { file: "b.txt", word: "BBB" },
  ];
  const order: string[] = [];
  const outcomes = await withCodex(run, PARALLEL, async (client) => {
    client.onNotification((method) => {
      if (method === "turn/started" || method === "turn/completed") {
        order.push(method);
      }
    });
    const threads: Thread[] = [];
    for (const { word } of works) {
      threads.push(await startThread(run, client, `parallel-${word}`));
    }
    // Both turns must end before this Codex is stopped, even when one fails.
    const settled = await Promise.allSettled(
      works.map(async ({ file, word }, index) => {
        const thread = threads[index];
        if (thread === undefined) {
          throw new Error("no thread for this turn");
        }
        const text = `Create ${file} containing ${word}, then say in one sentence what you did.`;
        const turn = await runTurn(run, client, { threadId: thread.threadId, text });
        const files = readdirSync(thread.folder);
        const content = readIfPresent(thread.folder, file).trim();
        const others = works.filter((work) => work.word !== word);
        const answer = readAnswer(turn);
        const isOtherNamed = others.some(
          (work) => answer.includes(work.word) || answer.includes(work.file),
        );
        const isAlone =
          turn.status === COMPLETED && files.length === 1 && content === word && !isOtherNamed;
        return {
          ...describeTurn(turn),
          files,
          isContentRight: content === word,
          isOtherNamed,
          isAlone,
        };
      }),
    );
    return settled.map((outcome) => {
      let turn: Record<string, unknown> & { isAlone: boolean | undefined };
      if (outcome.status === "fulfilled") {
        turn = outcome.value;
      } else {
        turn = { isAlone: undefined, error: readMessage(outcome.reason) };
      }
      return turn;
    });
  });
  const hasOverlapped = order.slice(0, works.length).every((method) => method === "turn/started");
  const detail = { hasOverlapped, turns: outcomes };
  const hasFailed = outcomes.some(({ isAlone }) => isAlone === undefined);
  if (hasFailed) {
    run.checks.absent(PARALLEL, { reason: "not judged: a turn failed", ...detail });
  } else if (hasOverlapped) {
    run.checks.ok(
      PARALLEL,
      outcomes.every(({ isAlone }) => isAlone === true),
      detail,
    );
  } else {
    run.checks.absent(PARALLEL, { reason: "the turns did not run at the same time", ...detail });
  }
}

/** Lists the windows of a snapshot of the limits. */
function listWindows(snapshot: z.infer<typeof SnapshotSchema>): Record<string, unknown>[] {
  return [snapshot.primary, snapshot.secondary].filter((window) => window !== null);
}

/** Records that the limits have a window, and the names of the fields: no value, plan nor credit. */
async function checkQuotas(run: Run): Promise<void> {
  const answer = await withCodex(run, QUOTAS, async (client) =>
    RateLimitsSchema.parse(await client.request("account/rateLimits/read", undefined)),
  );
  const windows = listWindows(answer.rateLimits);
  const updates = run.limitUpdates.map((update) => RateLimitsSchema.safeParse(update).data);
  const updatesWithWindow = updates.filter(
    (update) => update !== undefined && listWindows(update.rateLimits).length > 0,
  );
  const detail = {
    answerFields: Object.keys(answer),
    snapshotFields: Object.keys(answer.rateLimits),
    windowFields: [...new Set(windows.flatMap((window) => Object.keys(window)))],
    updatesReceived: updates.length,
    updatesWithWindow: updatesWithWindow.length,
  };
  if (windows.length > 0) {
    run.checks.ok(QUOTAS, true, detail);
  } else {
    run.checks.absent(QUOTAS, { reason: "the answer has no window", ...detail });
  }
}

/** Offers a tool that the client runs itself. */
async function checkDynamicTool(run: Run): Promise<void> {
  const calls: string[] = [];
  let unreadableRequests = 0;
  const text = `Use the ${SHOW_FILE} tool to show me hello.txt, then say done.`;
  const { thread, turn } = await withCodex(run, DYNAMIC_TOOL, async (client) => {
    client.onServerRequest("item/tool/call", (params) => {
      const call = ToolCallSchema.safeParse(params);
      if (!call.success) {
        unreadableRequests += 1;
        throw new Error(UNREADABLE_REQUEST);
      }
      calls.push(`${call.data.tool} ${call.data.arguments.path}`);
      const contentItems = [{ type: "inputText", text: "The user sees the file." }];
      return { contentItems, success: true };
    });
    const folder = join(run.folder, "dynamic");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "hello.txt"), "hello\n");
    const started = await startThread(run, client, "dynamic", { dynamicTools: [SHOW_FILE_TOOL] });
    const result = await runTurn(run, client, { threadId: started.threadId, text });
    return { thread: started, turn: result };
  });
  const tools = summarizeTools(readRollout(thread.threadId));
  const detail = {
    ...describeTurn(turn),
    calls,
    unreadableRequests,
    tools: { offered: tools.offered ?? "not said by the thread's file", called: tools.called },
  };
  if (calls.length === 0 && unreadableRequests > 0) {
    run.checks.absent(DYNAMIC_TOOL, { reason: UNREADABLE_REQUEST, ...detail });
  } else if (calls.length === 0) {
    const reason = explainAbsence(tools, new RegExp(`^${SHOW_FILE}$`));
    run.checks.absent(DYNAMIC_TOOL, { reason, ...detail });
  } else {
    const isRightFile = calls.every(
      (call) => call.startsWith(SHOW_FILE) && call.endsWith("hello.txt"),
    );
    run.checks.ok(DYNAMIC_TOOL, isRightFile && turn.status === COMPLETED, detail);
  }
}

/** Deletes the last thread that completed a turn, after a restart, then resumes it. */
async function checkDeletion(run: Run): Promise<void> {
  const threadId = run.finishedThreads.at(-1);
  if (threadId === undefined) {
    throw new Error("no thread to delete: no turn completed");
  }
  const filesBefore = listThreadFiles(CODEX_HOME, threadId).length;
  if (filesBefore === 0) {
    throw new Error("the thread has no file to delete");
  }
  const refusal = await withCodex(run, DELETION, async (client) => {
    await client.request("thread/delete", { threadId });
    return readRefusal(client, threadId);
  });
  const filesAfter = listThreadFiles(CODEX_HOME, threadId).length;
  // Only the databases are read: the same folder holds the login.
  const databasesNamingIt = readdirSync(CODEX_HOME)
    .filter((name) => DATABASE_FILE.test(name))
    .filter((name) => readFileSync(join(CODEX_HOME, name)).includes(threadId));
  run.checks.ok(DELETION, filesAfter === 0 && refusal !== null, {
    filesBefore,
    filesAfter,
    refusal,
    databasesNamingIt,
  });
}

/** Runs one check; when it throws, nothing was judged, and its detail says why. */
async function attempt(
  run: Run,
  name: string,
  action: (name: string) => Promise<void>,
): Promise<void> {
  try {
    await action(name);
  } catch (error) {
    run.checks.absent(name, { reason: "not judged", error: readMessage(error) });
  }
}

/** The checks that follow the models, in order. */
const CHECKS: { name: string; check: (run: Run) => Promise<void> }[] = [
  { name: FULL_TURN, check: checkFullTurn },
  { name: QUESTION, check: checkQuestion },
  { name: RESUME, check: checkResume },
  { name: LOST_SESSION, check: checkLostSession },
  { name: INTERRUPTION, check: checkInterruption },
  { name: PARALLEL, check: checkParallel },
  { name: QUOTAS, check: checkQuotas },
  { name: DYNAMIC_TOOL, check: checkDynamicTool },
  { name: DELETION, check: checkDeletion },
];

/** Says in the results that they are not complete, and why some checks that nobody asked for ran. */
function notePartialRun(checks: Checks, { names, added }: Selection): void {
  const meaning = "a run of these checks only: the full results are in another file";
  checks.note("partial run", { meaning, names, added });
}

/** Throws when the results or the transcripts cannot be written: a turn would then be paid for nothing. */
function requireOutput(checks: Checks): void {
  checks.save();
  const folder = join(OUTPUT_FOLDER, TRANSCRIPTS_FOLDER);
  mkdirSync(folder, { recursive: true });
  accessSync(folder, constants.W_OK);
}

/** Writes the verdicts given so far; when it fails, no other turn is started. */
function saveSoFar(run: Run): void {
  try {
    run.checks.save();
  } catch (error) {
    process.stderr.write(`${readMessage(error)}\n`);
    run.stopReason = "the results could not be written";
  }
}

/** Runs the chosen checks; false when a verdict is `ko`, or when the turns had to be stopped. */
export async function run(): Promise<boolean> {
  const selection = selectChecks(process.env[ONLY_VARIABLE], NEEDED_CHECKS);
  const scenario = selection.isPartial ? PARTIAL_SCENARIO : SCENARIO;
  const checks = new Checks(scenario);
  const state: Run = {
    scenario,
    checks,
    folder: join(CONVERSATIONS_FOLDER, `${scenario}-${Date.now()}`),
    settings: { model: "", effort: "" },
    stopReason: undefined,
    hasEndedTurn: false,
    finishedThreads: [],
    remembered: undefined,
    limitUpdates: [],
    transcripts: [],
    transcriptErrors: [],
  };
  let isSuccess: boolean;
  try {
    if (selection.isPartial) {
      notePartialRun(checks, selection);
    }
    // The account and the models cost nothing, and every turn needs them.
    await attempt(state, MODELS, () =>
      withCodex(state, MODELS, async (client) => {
        await readAccount(state, client);
        await checkModels(state, client);
      }),
    );
    const isModelMissing = state.settings.model === "" && state.stopReason === undefined;
    if (isModelMissing) {
      state.stopReason = "no model to use";
    }
    requireOutput(checks);
    for (const { name, check } of CHECKS.filter((one) => selection.names.includes(one.name))) {
      process.stdout.write(`${name}…\n`);
      await attempt(state, name, () => check(state));
      saveSoFar(state);
    }
    checks.ok("transcripts written", state.transcriptErrors.length === 0, {
      written: state.transcripts,
      errors: state.transcriptErrors,
    });
  } finally {
    isSuccess = checks.save();
  }
  return isSuccess && state.stopReason === undefined;
}
