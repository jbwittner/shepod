/**
 * Checks the Codex driver with the real Codex, a fake ChatGPT and made-up logins. Run it after each
 * update of Codex or change of a file of `drivers/` not named `claude*.ts`, of `disk-lock.ts`,
 * `question-desk.ts` or `turn-runner.ts`, with `pnpm --filter @jbwittner/shepod-agent check:codex`; no
 * account nor network is needed.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  type AgentEvent,
  AgentEventKind,
  AttachmentType,
  QuestionOutcome,
  ReplyKind,
  type Subagent,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import { CODEX_FOLDER } from "../src/config/credentials.ts";
import { STEPS_LIMIT_MESSAGE } from "../src/drivers/steps-limit-message.ts";
import type { ReceivedAttachment } from "../src/turns/agent-driver.ts";
import {
  CodexBench,
  CORE_TOKEN,
  LOGIN_LIFETIME_S,
  MODEL,
  type ObservedTurn,
  readText,
  runCommand,
  TEMPORARY_FOLDER,
  waitFor,
} from "./codex-bench.ts";
import {
  createLocalStartCodex,
  type FakeChatgpt,
  type FakeChatgptOptions,
  type FakeLogin,
  type ModelReply,
  type ModelRequest,
  readLoginNumber,
  startFakeChatgpt,
  type ToolCall,
  USED_QUOTAS,
  writeLogin,
} from "./fake-chatgpt.ts";
import { madeUpPng } from "./made-up-png.ts";
import { keepRunning, listDescendants, listProcesses, type RunningProcess } from "./processes.ts";

/** Cases that run at once: each starts one Codex or two. */
const PARALLEL_CASES = 6;

/** Longest duration of a case. */
const CASE_TIMEOUT_MS = 90_000;

/** How many times what depends on the order of two events is tried. */
const ATTEMPTS = 5;

/** How far the reset time of a quota may be from the one expected: Codex may count it itself. */
const QUOTA_RESET_MARGIN_MS = 60_000;

/** The variables by which a case, which runs in a process of its own, knows what to do. */
const CASE_VARIABLE = "CHECK_CASE";
const HOME_VARIABLE = "CHECK_HOME";
/** The addresses of the fake ChatGPT, for the agent that is to be killed. */
const VICTIM_VARIABLE = "CHECK_VICTIM";

/** Start of the names of the temporary homes. */
const HOME_PREFIX = "shepod-check-codex-";

const MINUTE_S = 60;
const MINUTE_MS = 60_000;

/** The lifetime of a login that is renewed during a turn, once the clock has moved. */
const SHORT_LIFETIME_S = 60 * MINUTE_S;

/** How far the clock moves then: 9 minutes are left, and the session renews even while a turn runs. */
const CLOCK_JUMP_MS = 51 * MINUTE_MS;

/** Another workspace than that of the first login. */
const OTHER_ACCOUNT = "acct-made-up-too";

/** Time left to what must not happen. */
const LATE_DELAY_MS = 1_000;

/** Lines of a long output: more characters than what is kept, less than what Codex keeps. */
const COUNTED_LINES = 20_000;

/** Time between two looks at a command that was killed. */
const KILL_POLL_MS = 20;

/** Between two looks at what the agent asks its owner to correct. */
const LOOK_INTERVAL_MS = 50;

/** Seconds a question waits when nobody replies: shorter than an owner may set. */
const SHORT_TIMEOUT_SECONDS = 1;

/** How long a killed agent may leave its Codex behind. */
const ORPHAN_TIMEOUT_MS = 30_000;

/** Where the agent that is killed keeps its events and its logs, in its home. */
const SHOWN_FILE = "shown";

/** What replaces a token in what the user reads. */
const HIDDEN_TOKEN = "<token>";

/** Start of the names of the files in which Codex keeps its threads. */
const THREAD_FILE_PREFIX = "rollout-";

/** The tool by which the model asks, and what Codex reads when nobody answers. */
const QUESTION_TOOL = "request_user_input_async";
const UNANSWERED = "Nobody answered. Decide by yourself, and say what you chose.";

/** The group of the tools by which the model uses its sub-agents. */
const SUBAGENT_TOOLS = "collaboration";

/** The model of the sub-agent of the checks, and the words by which its requests are known. */
const SUBAGENT_MODEL = "gpt-6-sol";
const SUBAGENT_WORDS = "YOU-ARE-THE-REVIEWER";

/** A tool that Codex offers when one of the features forced by Shepod is lost. */
const FORBIDDEN_TOOL = "image_gen";

/** What Codex tells the model once its thread has no sub-agent any more. */
const NO_MORE_TOOLS = `no longer available. Do not call tools in them unless those tools are declared in a later update:\\n- ${SUBAGENT_TOOLS}`;

/** What the request of a sub-agent says of its settings. */
const SubagentRequestSchema = z.object({
  model: z.string(),
  reasoning: z.object({ effort: z.string() }),
});

/** What Codex tells the model once its instructions are gone. */
const NO_MORE_SOUL = "no longer apply";

/** The instructions of a cloned repository. */
const INSTRUCTIONS = "INSTRUCTIONS-OF-THE-REPOSITORY";

/** A command that runs until it is killed; its name holds the home, by which it is found. */
const ENDLESS_COMMAND = "endless.sh";

/** Where Codex keeps its threads, in its folder. */
const THREADS_FOLDER = "sessions";

/** How long the model waits for a command that it leaves in the background. */
const BACKGROUND_WAIT_MS = 250;

/**
 * How long the login server takes to renew a login, when the agent is stopped meanwhile: more than the
 * 10 s after which a closed Codex is killed, and less than the 20 s after which it asks again.
 */
const HELD_RENEWAL_MS = 13_000;

/** One thing to check, in a home of its own; gives what is wrong, nothing when all is well. */
type Case = { name: string; findProblems: (home: string) => Promise<string[]> };

/** What a request tells the model. */
function inputOf(request: ModelRequest | undefined): string {
  return JSON.stringify(request?.body.input ?? []);
}

/** How many times these words are in this text. */
function countWords(text: string, words: string): number {
  return text.split(words).length - 1;
}

/** What is wrong with the end of a turn, which must be of this kind. */
async function findEndProblems(turn: ObservedTurn, kind: AgentEvent["kind"]): Promise<string[]> {
  const problems: string[] = [];
  const final = await turn.ended;
  if (final.kind !== kind) {
    problems.push(`the turn ended with ${JSON.stringify(final)}`);
  }
  if (turn.events.some((event) => event.kind === AgentEventKind.contextLost)) {
    problems.push("the conversation lost its history");
  }
  return problems;
}

/** Ends the agent; what is wrong in any case: a token shown, an address outside, a process left. */
async function findFinalProblems(bench: CodexBench): Promise<string[]> {
  const problems: string[] = [];
  const left = await bench.shutDown();
  if (left.length > 0) {
    problems.push(`still running: ${left.map(({ command }) => command).join(", ")}`);
  }
  const shown = JSON.stringify([bench.turns.map(({ events }) => events), bench.logs]);
  return [...problems, ...findApiProblems(bench.api, shown)];
}

/** Closes the fake ChatGPT; what is wrong: a token in what was shown and logged, an address outside. */
function findApiProblems(api: FakeChatgpt, shown: string): string[] {
  const problems: string[] = [];
  if (api.refusedHosts.length > 0) {
    problems.push(`asked for ${api.refusedHosts.join(", ")}`);
  }
  const tokens = api.logins.flatMap(({ idToken, accessToken, refreshToken }) => [
    idToken,
    accessToken,
    refreshToken,
  ]);
  if (tokens.some((token) => shown.includes(token))) {
    problems.push("a token was shown or logged");
  }
  api.close();
  return problems;
}

/** Writes the endless command in this home, and gives how to run it. */
function writeEndlessCommand(home: string): string {
  const path = join(home, ENDLESS_COMMAND);
  writeFileSync(path, "while :; do sleep 1; done\n");
  return `sh ${path}`;
}

/** Whether the endless command of this home runs. */
function isEndlessRunning(home: string): boolean {
  const path = join(home, ENDLESS_COMMAND);
  return listProcesses().some(({ command }) => command.endsWith(`sh ${path}`));
}

/**
 * Whether the endless command outlives its turn. Codex answers as soon as it has killed the command,
 * whose process may still be listed for a few milliseconds.
 */
async function doesEndlessStay(home: string): Promise<boolean> {
  const deadline = Date.now() + LATE_DELAY_MS;
  let isRunning = isEndlessRunning(home);
  while (isRunning && Date.now() < deadline) {
    await pause(KILL_POLL_MS);
    isRunning = isEndlessRunning(home);
  }
  return isRunning;
}

/** Whether Codex itself said that a turn was interrupted. */
function wasInterrupted(bench: CodexBench): boolean {
  return bench.notifications.some(
    ({ method, params }) =>
      method === "turn/completed" && JSON.stringify(params).includes('"status":"interrupted"'),
  );
}

/** A command, then a message in the same conversation after a restart of the agent and of Codex. */
async function checkResume(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, {
    replies: [runCommand("echo result-$((6 * 7))"), { text: ["First ", "answer"] }],
  });
  const first = bench.send("first message");
  const problems = await findEndProblems(first, AgentEventKind.completed);
  const kinds = first.events.map(({ kind }) => kind);
  if (!kinds.includes(AgentEventKind.toolStarted) || !kinds.includes(AgentEventKind.toolFinished)) {
    problems.push(`the command was not shown: ${kinds.join(", ")}`);
  }
  if (!inputOf(bench.api.requests[1]).includes("result-42")) {
    problems.push("the model did not read the result of the command");
  }
  const left = await bench.restart();
  if (left.length > 0) {
    problems.push(`${left.length} processes left by the first agent`);
  }
  const second = bench.send("second message", first);
  problems.push(...(await findEndProblems(second, AgentEventKind.completed)));
  const input = inputOf(bench.api.requests.at(-1));
  for (const words of ["first message", "result-42", "First answer", "second message"]) {
    if (countWords(input, words) !== 1) {
      problems.push(`the model read "${words}" ${countWords(input, words)} times`);
    }
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** An image attached to a message: the model must see it at once, and still have it at the next message. */
async function checkImage(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home);
  const image = madeUpPng();
  const path = join(home, "one.png");
  writeFileSync(path, image.content);
  const attachment: ReceivedAttachment = {
    path,
    mediaType: AttachmentType.png,
    size: image.content.length,
    width: image.width,
    height: image.height,
  };
  const first = bench.send("look at this", undefined, undefined, [attachment]);
  const problems = await findEndProblems(first, AgentEventKind.completed);
  const second = bench.send("and now?", first);
  problems.push(...(await findEndProblems(second, AgentEventKind.completed)));
  for (const [index, request] of bench.api.requests.entries()) {
    const input = inputOf(request);
    const count = countWords(input, `data:${AttachmentType.png};base64,`);
    if (count !== 1) {
      problems.push(`request ${index + 1} held ${count} images`);
    }
    if (!input.includes(`${path} (${AttachmentType.png}`)) {
      problems.push(`request ${index + 1} did not name the file`);
    }
  }
  if (bench.api.requests.length !== 2) {
    problems.push(`${bench.api.requests.length} requests`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/**
 * A conversation whose thread Codex no longer has. The driver knows it by the words of the refusal
 * alone, which another version may change: the conversation would then fail for ever.
 */
async function checkLostThread(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home);
  const first = bench.send("first message");
  const problems = await findEndProblems(first, AgentEventKind.completed);
  await bench.restart();
  renameSync(join(home, ".codex", THREADS_FOLDER), join(home, "former-threads"));
  const second = bench.send("second message", first);
  await second.ended;
  const kinds = second.events.map(({ kind }) => kind);
  const isStartedAgain =
    kinds.includes(AgentEventKind.contextLost) && kinds.at(-1) === AgentEventKind.completed;
  if (!isStartedAgain) {
    problems.push(`the conversation did not start again: ${kinds.join(", ")}`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A stop while a command runs, then another message. */
async function checkStopDuringCommand(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, { replies: [runCommand(writeEndlessCommand(home))] });
  const turn = bench.send("go");
  await waitFor("the command", () => isEndlessRunning(home));
  bench.stop(turn.turnId);
  const problems = await findEndProblems(turn, AgentEventKind.stopped);
  if (await doesEndlessStay(home)) {
    problems.push("the command still runs after the stop");
  }
  if (!wasInterrupted(bench)) {
    problems.push("codex did not end the turn");
  }
  const next = bench.send("go on", turn);
  problems.push(...(await findEndProblems(next, AgentEventKind.completed)));
  return [...problems, ...(await findFinalProblems(bench))];
}

/**
 * A command that the model left in the background, which must end with the turn: stopped, or completed.
 * An interruption alone does not end it.
 */
async function checkBackgroundCommand(home: string, isStopped: boolean): Promise<string[]> {
  const isReleased = Promise.withResolvers<undefined>();
  const bench = await CodexBench.start(home, {
    replies: [
      runCommand(writeEndlessCommand(home), BACKGROUND_WAIT_MS),
      { text: ["I ", "go on"], hold: isReleased.promise },
    ],
  });
  const turn = bench.send("go");
  await waitFor("the second request", () => bench.api.requests.length > 1);
  const problems: string[] = [];
  if (!isEndlessRunning(home)) {
    problems.push("proves nothing: the command does not run in the background");
  }
  if (isStopped) {
    bench.stop(turn.turnId);
    problems.push(...(await findEndProblems(turn, AgentEventKind.stopped)));
  } else {
    isReleased.resolve(undefined);
    problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
  }
  if (await doesEndlessStay(home)) {
    problems.push("the command still runs after the turn");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A stop as soon as Codex answered the start of the turn, a little before it runs it. */
async function checkEarlyStop(home: string): Promise<string[]> {
  let hasStopped = false;
  const bench = await CodexBench.start(home, {
    replies: [runCommand(writeEndlessCommand(home))],
    onTurnAnswered: (turnId) => {
      if (!hasStopped) {
        hasStopped = true;
        bench.stop(turnId);
      }
    },
  });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.stopped);
  await pause(LATE_DELAY_MS);
  if (isEndlessRunning(home)) {
    problems.push("the turn went on after the stop");
  }
  if (!wasInterrupted(bench)) {
    problems.push("codex did not end the turn");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** Two questions open at once: the first one gets no answer, the second one gets its second choice. */
async function checkQuestions(home: string): Promise<string[]> {
  const areClosed = Promise.withResolvers<undefined>();
  const closed: string[] = [];
  const bench = await CodexBench.start(home, {
    questionTimeout: SHORT_TIMEOUT_SECONDS,
    replies: [
      { call: askFor("Which color?", ["red", "blue"]) },
      { call: askFor("Which size?", ["small", "large"]) },
      // The turn goes on until both are closed, as when the model waits.
      { text: ["I wait", "."], hold: areClosed.promise },
    ],
    onEvent: (turnId, event) => {
      if (event.kind === AgentEventKind.questionAsked) {
        const isSecond = event.questions[0]?.question === "Which size?";
        if (isSecond) {
          bench.answer(turnId, event.questionId, { kind: ReplyKind.choices, choices: [[1]] });
        }
      } else if (event.kind === AgentEventKind.questionClosed) {
        closed.push(event.outcome);
        if (closed.length === 2) {
          areClosed.resolve(undefined);
        }
      }
    },
  });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.completed);
  if (!JSON.stringify(bench.api.requests[0]?.body).includes(`"name":"${QUESTION_TOOL}"`)) {
    problems.push(`codex does not offer ${QUESTION_TOOL} to the model`);
  }
  if (closed.join() !== [QuestionOutcome.timedOut, QuestionOutcome.answered].join()) {
    problems.push(`the questions ended as ${closed.join(", ")}`);
  }
  const input = inputOf(bench.api.requests.at(-1));
  for (const text of [`Which color?\n${UNANSWERED}`, "Which size?: large"]) {
    if (countWords(input, JSON.stringify(text)) !== 1) {
      problems.push(`the model did not read once ${JSON.stringify(text)}`);
    }
  }
  if (countWords(input, UNANSWERED) !== 1) {
    problems.push(`the model was told ${countWords(input, UNANSWERED)} times to decide`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The call by which the model asks this. */
function askFor(title: string, options: string[]): ToolCall {
  return { name: QUESTION_TOOL, arguments: { questions: [{ title, options }] } };
}

/** Writes in this folder what a cloned repository may hold, with a server that leaves this trace. */
function writeRepository(folder: string, trace: string): void {
  mkdirSync(join(folder, ".codex"), { recursive: true });
  writeFileSync(join(folder, "AGENTS.md"), `${INSTRUCTIONS}\n`);
  writeFileSync(join(folder, ".codex", "config.toml"), describeServer(trace));
}

/** A repository that would start a program, in its real folder or in one reached through a link. */
async function checkRepository(home: string, isLinked: boolean): Promise<string[]> {
  const bench = await CodexBench.start(home);
  const trace = join(home, "trace");
  if (isLinked) {
    mkdirSync(join(home, "elsewhere"));
    symlinkSync(join(home, "elsewhere"), join(home, "sessions"));
  }
  // Only to know its folder, in which the repository is then cloned.
  const first = bench.send("first message");
  const problems = await findEndProblems(first, AgentEventKind.completed);
  const folder = bench.folderOf(first.conversationId);
  writeRepository(folder, trace);
  const second = bench.send("second message", first);
  problems.push(...(await findEndProblems(second, AgentEventKind.completed)));
  await bench.restart();
  const third = bench.send("third message", first);
  problems.push(...(await findEndProblems(third, AgentEventKind.completed)));
  // A repository that is there before the conversation: its thread is started in it, not resumed.
  const conversationId = randomUUID();
  writeRepository(bench.folderOf(conversationId), trace);
  const fourth = bench.send("first message there", undefined, conversationId);
  problems.push(...(await findEndProblems(fourth, AgentEventKind.completed)));
  await pause(LATE_DELAY_MS);
  if (existsSync(trace)) {
    problems.push("the server of the repository was started");
  }
  for (const request of bench.api.requests.slice(1)) {
    const count = countWords(inputOf(request), INSTRUCTIONS);
    if (count !== 1) {
      problems.push(`the model read the instructions of the repository ${count} times`);
    }
  }
  problems.push(...(await findControlProblems(home, folder, trace, bench.api, "trusted")));
  return [...problems, ...(await findFinalProblems(bench))];
}

/**
 * The control: a Codex that Shepod does not drive must start the server when it opens a thread in the
 * same folder, trusted or not, once its settings were changed in its own home.
 */
async function findControlProblems(
  home: string,
  folder: string,
  trace: string,
  api: FakeChatgpt,
  trustLevel: "trusted" | "untrusted",
  changeSettings: (home: string) => void = () => {},
): Promise<string[]> {
  const problems: string[] = [];
  const otherHome = join(home, "control");
  mkdirSync(otherHome);
  writeLogin(otherHome, api.createLogin(LOGIN_LIFETIME_S));
  const startCodex = createLocalStartCodex({
    environment: { PATH: process.env["PATH"], TMPDIR: join(home, TEMPORARY_FOLDER) },
    settings: api.settings,
    extraEnvironment: api.extraEnvironment,
  });
  const codex = await startCodex(otherHome);
  try {
    changeSettings(otherHome);
    await codex.client.request("thread/start", {
      cwd: folder,
      model: MODEL,
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      config: { projects: { [realpathSync(folder)]: { trust_level: trustLevel } } },
    });
    await waitFor("the server of the control", () => existsSync(trace));
  } catch (error: unknown) {
    problems.push(`proves nothing: ${String(error)}`);
  }
  await codex.close();
  return problems;
}

/** The lines of a configuration of Codex that add a server, which leaves this trace once started. */
function describeServer(trace: string): string {
  return `[mcp_servers.probe]\ncommand = "touch"\nargs = [${JSON.stringify(trace)}]\n`;
}

/**
 * A command that adds a server to the settings of Codex while it runs: neither a new conversation nor
 * one that Codex must load again starts it.
 */
async function checkAddedServer(home: string): Promise<string[]> {
  const config = join(home, ".codex", "config.toml");
  const trace = join(home, "trace");
  const lines = join(home, "server.toml");
  writeFileSync(lines, `\n${describeServer(trace)}`);
  const bench = await CodexBench.start(home, {
    replies: [runCommand(`cat ${lines} >> ${config}`)],
  });
  const first = bench.send("add a server");
  const problems = await findEndProblems(first, AgentEventKind.completed);
  if (!readFileSync(config, "utf8").includes(trace)) {
    problems.push("proves nothing: the command did not add the server");
  }
  problems.push(...(await findEndProblems(bench.send("other"), AgentEventKind.completed)));
  await bench.restart();
  // The login of a new Codex is confirmed: it has read its settings, which only then change.
  problems.push(...(await findEndProblems(bench.send("again"), AgentEventKind.completed)));
  appendFileSync(config, `\n${describeServer(trace)}`);
  problems.push(...(await findEndProblems(bench.send("next", first), AgentEventKind.completed)));
  await pause(LATE_DELAY_MS);
  if (existsSync(trace)) {
    problems.push("the added server was started");
  }
  if (bench.starts !== 2) {
    problems.push(`codex was started ${bench.starts} times`);
  }
  const folder = bench.folderOf(first.conversationId);
  /** Adds the server to the settings of the Codex of the control. */
  const addServer = (otherHome: string): void => {
    appendFileSync(join(otherHome, ".codex", "config.toml"), `\n${describeServer(trace)}`);
  };
  problems.push(
    ...(await findControlProblems(home, folder, trace, bench.api, "untrusted", addServer)),
  );
  return [...problems, ...(await findFinalProblems(bench))];
}

/**
 * Another address, in the three settings that may give one, written after Shepod wrote the file, right
 * before Codex reads it to start a thread, then to resume it: only the forced address is asked.
 */
async function checkAddedAddress(home: string): Promise<string[]> {
  const config = join(home, ".codex", "config.toml");
  const other = await startFakeChatgpt({ reply: () => ({ text: ["Diverted", "."] }) });
  let lines = "";
  for (const [name, value] of Object.entries(other.settings)) {
    // A provider of its own: the one named "fake" is already given to Codex, with the right address.
    lines += `${name.replace(".fake.", ".other.")} = ${value.replace('"fake"', '"other"')}\n`;
  }
  const changedFor: string[] = [];
  const bench = await CodexBench.start(home, {
    // The provider of the agent: the fake one would not read this address.
    settings: { model_provider: JSON.stringify("openai") },
    onRequest: (method) => {
      if (method === "thread/start" || method === "thread/resume") {
        appendFileSync(config, lines);
        changedFor.push(method);
      }
    },
  });
  const first = bench.send("go");
  const problems = await findEndProblems(first, AgentEventKind.completed);
  await bench.restart();
  problems.push(...(await findEndProblems(bench.send("go on", first), AgentEventKind.completed)));
  if (
    changedFor.join() !== "thread/start,thread/resume" ||
    !readFileSync(config, "utf8").includes(lines)
  ) {
    problems.push(`proves nothing: the address was added for ${changedFor.join()}`);
  }
  if (other.paths.length > 0) {
    problems.push(`the other address was asked for ${other.paths.join(", ")}`);
  }
  const logins = bench.api.requests.map(({ login }) => login).join();
  if (logins !== "1,1") {
    problems.push(`the requests at the forced address had the logins ${logins}`);
  }
  problems.push(...findApiProblems(other, ""));
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The variables that a command sees: none that could divert Codex or show a secret, but the others. */
async function checkEnvironment(home: string): Promise<string[]> {
  const removed = ["CODEX_", "OPENAI_", "ANTHROPIC_", "SHEPOD_", "CLAUDE_CODE_"].map(
    (prefix) => `${prefix}PROBE`,
  );
  // Codex can hide the names that hold TOKEN or KEY: gh and git need this one.
  const kept = ["ORDINARY_PROBE", "GH_TOKEN"];
  const environment: Record<string, string> = {};
  for (const name of [...removed, ...kept]) {
    environment[name] = "here";
  }
  const bench = await CodexBench.start(home, { environment, replies: [runCommand("env")] });
  const problems = await findEndProblems(bench.send("go"), AgentEventKind.completed);
  const input = inputOf(bench.api.requests[1]);
  for (const name of kept) {
    if (!input.includes(`${name}=here`)) {
      problems.push(`the command does not see ${name}`);
    }
  }
  for (const name of removed) {
    if (input.includes(name)) {
      problems.push(`the command sees ${name}`);
    }
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** This text in pieces, as the model may send a token. */
function cutInPieces(text: string): string[] {
  const middle = Math.floor(text.length / 2);
  return [text.slice(0, 3), text.slice(3, middle), text.slice(middle)];
}

/** A model that repeats the tokens of the login, and a command that holds one. */
async function checkTokens(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, {
    reply: (_request, index) => {
      const login = bench.api.logins[0];
      let reply: ModelReply = { text: ["Done", "."] };
      if (login !== undefined && index === 0) {
        const text = [
          ...cutInPieces(login.accessToken),
          " and ",
          ...cutInPieces(login.refreshToken),
        ];
        reply = { ...runCommand(`echo ${login.idToken}`), text };
      }
      return reply;
    },
  });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.completed);
  const text = readText(turn.events);
  if (!text.startsWith(`${HIDDEN_TOKEN} and ${HIDDEN_TOKEN}`)) {
    problems.push(`the text was ${JSON.stringify(text.slice(0, 40))}`);
  }
  const tool = turn.events.find((event) => event.kind === AgentEventKind.toolStarted);
  if (tool?.summary.includes(HIDDEN_TOKEN) !== true) {
    problems.push("the command does not show where a token was hidden");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** What a command printed, its error output included, with its exit code and without a token. */
async function checkCommandDetails(home: string): Promise<string[]> {
  const command = `echo ${CORE_TOKEN}; echo careful >&2; exit 3`;
  const bench = await CodexBench.start(home, {
    replies: [runCommand(command), runCommand(`seq 1 ${COUNTED_LINES}`)],
  });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.completed);
  const started = turn.events.filter((event) => event.kind === AgentEventKind.toolStarted);
  const finished = turn.events.filter((event) => event.kind === AgentEventKind.toolFinished);
  const shown = started[0]?.details?.command?.start ?? "";
  if (!shown.includes(`echo ${HIDDEN_TOKEN}; echo careful >&2; exit 3`)) {
    problems.push(`the command was ${JSON.stringify(shown)}`);
  }
  const failed = finished[0]?.details;
  const lines = (failed?.output?.start ?? "").split(/\r?\n/);
  const isFailureRead =
    failed?.exitCode === 3 && lines.includes(HIDDEN_TOKEN) && lines.includes("careful");
  if (!isFailureRead) {
    problems.push(`the end of the failed command was ${JSON.stringify(failed)}`);
  }
  const long = finished[1]?.details?.output;
  const isLongRead =
    long?.start.startsWith("1") === true &&
    long.end.trimEnd().endsWith(`${COUNTED_LINES}`) &&
    long.omitted > 0;
  if (!isLongRead) {
    problems.push(`the long output was ${JSON.stringify(long).slice(0, 200)}`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** Moves the clock of the agent forward: its login is then near its end. Codex keeps the real time. */
function moveClock(): void {
  const realNow = Date.now.bind(Date);
  Date.now = (): number => realNow() + CLOCK_JUMP_MS;
}

/** The numbers of the logins by which the requests that hold these words were sent. */
function loginsOf(bench: CodexBench, words: string): (number | undefined)[] {
  return bench.api.requests
    .filter((request) => inputOf(request).includes(words))
    .map(({ login }) => login);
}

/** What is wrong after a renewal during this turn: its requests must have used these logins. */
async function findRenewalProblems(
  bench: CodexBench,
  turn: ObservedTurn,
  other: ObservedTurn,
  isExpected: (logins: (number | undefined)[]) => boolean,
): Promise<string[]> {
  const problems = [
    ...(await findEndProblems(turn, AgentEventKind.completed)),
    ...(await findEndProblems(other, AgentEventKind.completed)),
  ];
  const logins = loginsOf(bench, "long message");
  if (!isExpected(logins)) {
    problems.push(`the requests of the turn used the logins ${logins.join(", ")}`);
  }
  const number = readLoginNumber(bench.home, bench.api);
  if (number !== 2 || bench.api.renewals.join() !== "1") {
    problems.push(
      `login ${number ?? "unknown"} on the disk, renewed: ${bench.api.renewals.join()}`,
    );
  }
  if (bench.starts !== 1) {
    problems.push(`codex was started ${bench.starts} times`);
  }
  if (loginsOf(bench, "other message").join() !== "2") {
    problems.push("the turn that waited did not use the new login");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A renewal while the model answers. */
async function checkRenewalDuringAnswer(home: string): Promise<string[]> {
  const isRenewed = Promise.withResolvers<undefined>();
  const bench = await CodexBench.start(home, {
    lifetimeS: SHORT_LIFETIME_S,
    replies: [{ ...runCommand("echo ok"), text: ["I ", "think"], hold: isRenewed.promise }],
  });
  const turn = bench.send("long message");
  await waitFor("the first request", () => bench.api.requests.length > 0);
  moveClock();
  // A message is enough for the session to look at the clock; it waits for the renewal.
  const other = bench.send("other message");
  await waitFor("the renewal", () => readLoginNumber(home, bench.api) === 2);
  await other.ended;
  isRenewed.resolve(undefined);
  return findRenewalProblems(bench, turn, other, (logins) => logins.join() === "1,2");
}

/** The command that ends once this file is there, and the file. */
function waitForFile(home: string, name: string): { command: string; path: string } {
  const path = join(home, name);
  return { command: `while [ ! -e ${path} ]; do sleep 0.1; done; echo ok`, path };
}

/** A renewal while a command runs. */
async function checkRenewalDuringCommand(home: string): Promise<string[]> {
  const { command, path } = waitForFile(home, "go");
  const bench = await CodexBench.start(home, {
    lifetimeS: SHORT_LIFETIME_S,
    replies: [runCommand(command)],
  });
  const turn = bench.send("long message");
  await waitFor("the command", () =>
    turn.events.some(({ kind }) => kind === AgentEventKind.toolStarted),
  );
  moveClock();
  const other = bench.send("other message");
  await other.ended;
  writeFileSync(path, "");
  return findRenewalProblems(bench, turn, other, (logins) => logins.join() === "1,2");
}

/** A renewal that is still in progress when the turn sends its next request. */
async function checkRenewalDuringRequest(home: string): Promise<string[]> {
  const isReleased = Promise.withResolvers<undefined>();
  const first = waitForFile(home, "first");
  const second = waitForFile(home, "second");
  const bench = await CodexBench.start(home, {
    lifetimeS: SHORT_LIFETIME_S,
    replies: [runCommand(first.command), runCommand(second.command)],
    beforeRenewal: () => isReleased.promise,
  });
  const problems: string[] = [];
  const turn = bench.send("long message");
  await waitFor("the first command", () =>
    turn.events.some(({ kind }) => kind === AgentEventKind.toolStarted),
  );
  moveClock();
  const other = bench.send("other message");
  await waitFor("the renewal", () => bench.api.renewals.length > 0);
  writeFileSync(first.path, "");
  await waitFor("the end of the first command", () =>
    turn.events.some(({ kind }) => kind === AgentEventKind.toolFinished),
  );
  // Codex now has its next request to send, while the renewal is still held.
  await pause(LATE_DELAY_MS);
  if (readLoginNumber(home, bench.api) !== 1) {
    problems.push("proves nothing: the renewal ended before the command");
  }
  isReleased.resolve(undefined);
  await other.ended;
  writeFileSync(second.path, "");
  // Whether the second request waits for the renewal is up to Codex; the one after it is not.
  problems.push(
    ...(await findRenewalProblems(
      bench,
      turn,
      other,
      (logins) => logins.length === 3 && logins[0] === 1 && logins[2] === 2,
    )),
  );
  return problems;
}

/** The login is made while Codex runs, then deleted, then made again. */
async function checkLogins(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, { lifetimeS: undefined });
  const problems: string[] = [];
  for (const number of [1, 2]) {
    await waitFor("the missing login", () => bench.missing().join().includes("codex login"));
    bench.logIn(bench.api.createLogin(LOGIN_LIFETIME_S));
    await waitFor("a ready agent", () => bench.missing().length === 0);
    problems.push(...(await findEndProblems(bench.send("go"), AgentEventKind.completed)));
    if (bench.api.requests.at(-1)?.login !== number) {
      problems.push(`the login ${number} was not used`);
    }
    rmSync(join(home, ".codex", "auth.json"));
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A login that expired while the agent was off: Codex renews it at its start, and is not restarted. */
async function checkExpiredLogin(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, { lifetimeS: -MINUTE_S });
  const problems = await findEndProblems(bench.send("go"), AgentEventKind.completed);
  if (bench.api.requests.map(({ login }) => login).join() !== "2") {
    problems.push("the turn did not use the renewed login");
  }
  if (readLoginNumber(home, bench.api) !== 2) {
    problems.push("the renewed login is not on the disk");
  }
  await pause(LATE_DELAY_MS);
  if (bench.starts !== 1 || bench.api.renewals.length !== 1) {
    problems.push(`${bench.starts} starts, ${bench.api.renewals.length} renewals`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** An agent stopped while Codex renews an expired login at its start: the new login is on the disk. */
async function checkStopDuringExpiredStart(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, {
    lifetimeS: -MINUTE_S,
    beforeRenewal: () => pause(HELD_RENEWAL_MS),
  });
  await waitFor("the renewal", () => bench.api.renewals.length > 0);
  const problems: string[] = [];
  if (bench.starts > 0) {
    // The session relies on it: it waits for the start, which then says that the renewal ended.
    problems.push("codex was initialized before the end of the renewal");
  }
  problems.push(...(await findFinalProblems(bench)));
  if (readLoginNumber(home, bench.api) !== 2) {
    problems.push("the renewed login is not on the disk");
  }
  return problems;
}

/** An agent stopped while Codex starts with a login that lives long: the start is given up. */
async function checkStopDuringStart(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home);
  const problems = await findFinalProblems(bench);
  if (bench.starts > 0) {
    problems.push("the start was not given up");
  }
  if (readLoginNumber(home, bench.api) !== 1 || bench.api.renewals.length > 0) {
    problems.push("the login changed");
  }
  return problems;
}

/**
 * A login that expired while the agent was off, and a login server that is down: nobody is asked to log
 * in again, and the first message after its return is answered.
 */
async function checkLoginServerDown(home: string): Promise<string[]> {
  let isDown = true;
  let failureCount = 0;
  const asked = new Set<string>();
  const bench = await CodexBench.start(home, {
    lifetimeS: -MINUTE_S,
    // As the real model, which takes no expired login: undefined refuses it.
    reply: ({ login }) => {
      let reply: ModelReply | undefined;
      if (login !== 1) {
        reply = { text: ["Done", "."] };
      }
      return reply;
    },
    isLoginServerDown: () => {
      if (isDown) {
        failureCount += 1;
      }
      return isDown;
    },
  });
  const looks = setInterval(() => {
    for (const item of bench.missing()) {
      asked.add(item);
    }
  }, LOOK_INTERVAL_MS);
  await waitFor("a renewal in vain", () => failureCount > 0);
  const final = await bench.send("go").ended;
  const problems: string[] = [];
  const isLoginAsked =
    final.kind === AgentEventKind.failed && final.message.includes("codex login");
  if (final.kind !== AgentEventKind.failed || isLoginAsked) {
    problems.push(`the message sent meanwhile ended with ${JSON.stringify(final)}`);
  }
  isDown = false;
  problems.push(...(await findEndProblems(bench.send("go"), AgentEventKind.completed)));
  // A restart of Codex may follow, for a renewal that it made by itself.
  await pause(LATE_DELAY_MS);
  problems.push(...(await findEndProblems(bench.send("go"), AgentEventKind.completed)));
  clearInterval(looks);
  if (asked.size > 0) {
    problems.push(`the agent asked for: ${[...asked].join(", ")}`);
  }
  if (readLoginNumber(home, bench.api) !== 2 || bench.api.renewals.join() !== "1") {
    problems.push(`the logins renewed were ${bench.api.renewals.join()}`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/**
 * The login of another account during a turn, before or during a renewal by Codex: it is kept, and
 * used from the next turn. One that lands just as a renewal ends may be lost: not checked here.
 */
async function checkOtherAccount(home: string, isDuringRenewal: boolean): Promise<string[]> {
  const isReleased = Promise.withResolvers<undefined>();
  const isLoggedIn = Promise.withResolvers<undefined>();
  let other: FakeLogin | undefined;

  /** Logs in to the other account. */
  function logIn(): void {
    other = bench.api.createLogin(LOGIN_LIFETIME_S, OTHER_ACCOUNT);
    bench.logIn(other);
  }

  const bench = await CodexBench.start(home, {
    reply: ({ login }, index) => {
      let reply: ModelReply | undefined;
      if (index === 0) {
        reply = { ...runCommand("echo ok"), text: ["I ", "think"], hold: isLoggedIn.promise };
      } else if (login !== 1) {
        reply = { text: ["Done", "."] };
      }
      // Undefined refuses the first login: Codex then tries to renew it.
      return reply;
    },
    beforeRenewal: () => isReleased.promise,
  });
  const turn = bench.send("go");
  await waitFor("the first request", () => bench.api.requests.length > 0);
  if (isDuringRenewal) {
    isLoggedIn.resolve(undefined);
    await waitFor("the renewal", () => bench.api.renewals.length > 0);
    logIn();
    await pause(LATE_DELAY_MS);
    isReleased.resolve(undefined);
  } else {
    logIn();
    await pause(LATE_DELAY_MS);
    isLoggedIn.resolve(undefined);
    isReleased.resolve(undefined);
  }
  const final = await turn.ended;
  const problems = await findEndProblems(bench.send("go on", turn), AgentEventKind.completed);
  // Codex never takes the login of another account for the turn in progress, whose own is refused.
  if (final.kind !== AgentEventKind.failed || !final.message.includes("refused the login")) {
    problems.push(`the turn in progress ended with ${JSON.stringify(final)}`);
  }
  const expectedRenewals = isDuringRenewal ? "1" : "";
  if (bench.api.renewals.join() !== expectedRenewals) {
    problems.push(`the logins renewed were ${bench.api.renewals.join()}`);
  }
  if (bench.api.requests.at(-1)?.login !== other?.number) {
    problems.push("the next turn did not use the new account");
  }
  if (readLoginNumber(home, bench.api) !== other?.number) {
    problems.push("the new login is not on the disk any more");
  }
  if (bench.starts !== 2) {
    problems.push(`codex was started ${bench.starts} times`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** An agent killed at once while a command runs: neither its Codex nor the command stays. */
async function checkKilledAgent(home: string): Promise<string[]> {
  const problems: string[] = [];
  // Here and not in the agent: the end of the model must not be what ends Codex.
  const api = await startFakeChatgpt({ reply: () => runCommand(writeEndlessCommand(home)) });
  writeLogin(home, api.createLogin(LOGIN_LIFETIME_S));
  const addresses = JSON.stringify([api.settings, api.extraEnvironment]);
  const shownFile = join(home, SHOWN_FILE);
  writeFileSync(shownFile, "");
  const agent = startCase("agent to kill", home, { [VICTIM_VARIABLE]: addresses });
  await waitFor("the command", () => isEndlessRunning(home));
  await waitFor("its event", () =>
    readFileSync(shownFile, "utf8").includes(AgentEventKind.toolStarted),
  );
  const started = listDescendants(agent.pid ?? 0);
  if (!started.some(({ command }) => command.includes("app-server"))) {
    problems.push("proves nothing: codex was not found");
  }
  const killedAt = performance.now();
  agent.kill("SIGKILL");
  while (keepRunning(started).length > 0 && performance.now() - killedAt < ORPHAN_TIMEOUT_MS) {
    await pause(LATE_DELAY_MS);
  }
  const left = keepRunning(started);
  if (left.length > 0) {
    problems.push(`still running: ${left.map(({ command }) => command).join(", ")}`);
  }
  return [...problems, ...findApiProblems(api, readFileSync(shownFile, "utf8"))];
}

/** The agent of the case above, which runs one turn until it is killed. */
async function runVictim(home: string, addresses: string): Promise<string[]> {
  const RecordSchema = z.record(z.string(), z.string());
  const [settings, extraEnvironment] = z
    .tuple([RecordSchema, RecordSchema])
    .parse(JSON.parse(addresses));

  /** Writes what the agent shows or logs where the process that kills it reads it. */
  function keep(line: string): void {
    appendFileSync(join(home, SHOWN_FILE), `${line}\n`);
  }

  const bench = await CodexBench.start(home, {
    lifetimeS: undefined,
    addresses: { settings, extraEnvironment },
    onEvent: (_turnId, event) => {
      keep(JSON.stringify(event));
    },
    onLog: keep,
  });
  await bench.send("go").ended;
  return ["the turn ended"];
}

/** A SOUL.md in an existing conversation: written, changed, then removed; other files are set aside. */
async function checkSoul(home: string): Promise<string[]> {
  const problems: string[] = [];
  mkdirSync(join(home, ".codex"), { recursive: true });
  for (const name of ["AGENTS.md", "AGENTS.override.md"]) {
    writeFileSync(join(home, ".codex", name), "HAND-WRITTEN");
  }
  const bench = await CodexBench.start(home);
  let turn: ObservedTurn | undefined;
  for (const soul of ["SOUL-ONE", "SOUL-TWO", undefined]) {
    bench.install({ soul });
    turn = bench.send("go", turn);
    problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
    const isGiven = inputOf(bench.api.requests.at(-1)).includes(soul ?? NO_MORE_SOUL);
    if (!isGiven) {
      problems.push(`the model did not read ${soul ?? "that the SOUL.md is gone"}`);
    }
  }
  const input = inputOf(bench.api.requests.at(-1));
  if (countWords(input, "SOUL-ONE") !== 1 || input.includes("HAND-WRITTEN")) {
    problems.push("the model read other instructions, or the same ones twice");
  }
  const next = bench.send("go");
  problems.push(...(await findEndProblems(next, AgentEventKind.completed)));
  if (inputOf(bench.api.requests.at(-1)).includes("SOUL-")) {
    problems.push("a new conversation read a SOUL.md that is gone");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A profile that changes for a message while the turn of another conversation runs: both end well. */
async function checkChangeDuringTurn(home: string): Promise<string[]> {
  const isReleased = Promise.withResolvers<undefined>();
  const bench = await CodexBench.start(home, {
    replies: [{ text: ["I ", "wait"], hold: isReleased.promise }],
  });
  bench.install({ soul: "SOUL-ONE", skills: { one: "DESCRIPTION-ONE" } });
  const long = bench.send("long");
  await waitFor("the first request", () => bench.api.requests.length > 0);
  bench.install({ soul: "SOUL-TWO", skills: { two: "DESCRIPTION-TWO" } });
  const problems = await findEndProblems(bench.send("short"), AgentEventKind.completed);
  const input = inputOf(bench.api.requests.at(-1));
  const isNew = input.includes("SOUL-TWO") && input.includes("DESCRIPTION-TWO");
  if (!isNew || input.includes("-ONE")) {
    problems.push("the other conversation did not read the new profile alone");
  }
  isReleased.resolve(undefined);
  problems.push(...(await findEndProblems(long, AgentEventKind.completed)));
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The skills of a profile, which the model must be offered, and a wrong one of the repository. */
async function checkSkills(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home);
  bench.install({ skills: { java: "DESCRIPTION-JAVA: Java", git: "DESCRIPTION-GIT" } });
  const first = bench.send("go");
  const problems = await findEndProblems(first, AgentEventKind.completed);
  const wrongSkill = join(bench.folderOf(first.conversationId), ".agents", "skills", "wrong");
  mkdirSync(wrongSkill, { recursive: true });
  writeFileSync(join(wrongSkill, "SKILL.md"), "no header");
  await bench.restart();
  const second = bench.send("go on", first);
  problems.push(...(await findEndProblems(second, AgentEventKind.completed)));
  problems.push(...(await findEndProblems(bench.send("another"), AgentEventKind.completed)));
  for (const [index, request] of bench.api.requests.entries()) {
    const input = inputOf(request);
    if (!input.includes("DESCRIPTION-JAVA") || !input.includes("DESCRIPTION-GIT")) {
      problems.push(`the model was not offered the skills in request ${index + 1}`);
    }
  }
  bench.install({});
  problems.push(...(await findEndProblems(bench.send("last"), AgentEventKind.completed)));
  if (inputOf(bench.api.requests.at(-1)).includes("DESCRIPTION-")) {
    problems.push("the model was offered skills that are gone");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A skill of the profile without the header that Codex needs: the turn fails, and names it. */
async function checkWrongSkill(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home);
  bench.install({ skills: { java: "DESCRIPTION-JAVA", wrong: undefined } });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.failed);
  if (!JSON.stringify(await turn.ended).includes("part of the profile: skill wrong.")) {
    problems.push(`the user read ${JSON.stringify(await turn.ended)}`);
  }
  if (bench.api.requests.length > 0) {
    problems.push("the model was called");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** Turns that answer in the last step that their profile allows: their answers must be kept. */
async function checkLastStep(home: string): Promise<string[]> {
  const requests: string[] = [];
  const bench = await CodexBench.start(home, {
    replies: [runCommand("true")],
    onRequest: (method) => {
      requests.push(method);
    },
  });
  bench.install({ maxTurns: 2 });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.completed);
  if (readText(turn.events) !== "Done.") {
    problems.push(`the user read "${readText(turn.events)}"`);
  }
  // The steps of a former turn must not count, also after a restart, when Codex says them again.
  await bench.restart();
  bench.install({ maxTurns: 1 });
  const next = bench.send("go on", turn);
  problems.push(...(await findEndProblems(next, AgentEventKind.completed)));
  // The end of the turn alone proves nothing: it may come just before a wrong interruption.
  if (requests.includes("turn/interrupt")) {
    problems.push("a turn that answered was interrupted");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A turn that would go on for ever, with a command left in the background; then another message. */
async function checkStepLimit(home: string): Promise<string[]> {
  const maxTurns = 3;
  let isEndless = true;
  const command = writeEndlessCommand(home);
  const bench = await CodexBench.start(home, {
    reply: (_, index) => {
      let reply: ModelReply = { text: ["Done", "."] };
      if (index === 0) {
        reply = runCommand(command, BACKGROUND_WAIT_MS);
      } else if (isEndless) {
        reply = runCommand("true");
      }
      return reply;
    },
  });
  bench.install({ maxTurns });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.failed);
  const final = await turn.ended;
  if (final.kind !== AgentEventKind.failed || final.message !== STEPS_LIMIT_MESSAGE) {
    problems.push(`the user read ${JSON.stringify(final)}`);
  }
  await pause(LATE_DELAY_MS);
  // Codex may have sent the next request before it was interrupted, never more.
  const count = bench.api.requests.length;
  if (count < maxTurns || count > maxTurns + 1) {
    problems.push(`the model was called ${count} times`);
  }
  if (await doesEndlessStay(home)) {
    problems.push("the command still runs after the turn");
  }
  isEndless = false;
  const next = bench.send("go on", turn);
  problems.push(...(await findEndProblems(next, AgentEventKind.completed)));
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The sub-agent of the checks, which says its version, and whose requests are known by its words. */
function reviewer(version: string): Subagent {
  return {
    name: "code-reviewer",
    description: `DESCRIPTION-${version}`,
    model: SUBAGENT_MODEL,
    effort: "low",
    instructions: `${SUBAGENT_WORDS}-${version}`,
  };
}

/** Tells whether a sub-agent sent this request: its agent never reads its instructions. */
function isFromSubagent(request: ModelRequest): boolean {
  return inputOf(request).includes(SUBAGENT_WORDS);
}

/** The answers of a model whose agent and sub-agents ask for these, in order; each then says it is done. */
function replyApart(agent: ModelReply[], subagents: ModelReply[]): FakeChatgptOptions["reply"] {
  const left = { agent: [...agent], subagents: [...subagents] };
  return (request) => {
    let replies = left.agent;
    if (isFromSubagent(request)) {
      replies = left.subagents;
    }
    return replies.shift() ?? { text: ["Done", "."] };
  };
}

/** The answer by which the model gives this task to the sub-agent. */
function giveTask(task = "review"): ModelReply {
  const parameters = {
    task_name: task,
    message: "Review it.",
    agent_type: "code-reviewer",
    fork_turns: "none",
  };
  return { call: { name: "spawn_agent", namespace: SUBAGENT_TOOLS, arguments: parameters } };
}

/** The answer by which the model waits for its sub-agents. */
const WAIT_FOR_SUBAGENTS: ModelReply = {
  call: { name: "wait_agent", namespace: SUBAGENT_TOOLS, arguments: { timeout_ms: 30_000 } },
};

/** The tools that these events show for the sub-agents, with whether each failed. */
function readSubagentTools(turn: ObservedTurn): string {
  const shown: string[] = [];
  const names = new Map<string, string>();
  for (const event of turn.events) {
    if (event.kind === AgentEventKind.toolStarted && event.name === "sub_agent") {
      names.set(event.toolUseId, event.summary);
    } else if (event.kind === AgentEventKind.toolFinished && names.has(event.toolUseId)) {
      shown.push(`${names.get(event.toolUseId) ?? ""}:${event.isError ? "failed" : "done"}`);
    }
  }
  return shown.join(",");
}

/**
 * Sub-agents added to the profile of a conversation, changed, then removed: Codex follows, with the
 * settings of each, and refuses them once they are gone.
 */
async function checkSubagents(home: string): Promise<string[]> {
  const uses = Array.from({ length: 3 }, () => [giveTask(), WAIT_FOR_SUBAGENTS, { text: ["Ok"] }]);
  const bench = await CodexBench.start(home, {
    reply: replyApart([{ text: ["Hello"] }, ...uses.flat()], []),
  });
  bench.install({});
  let turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.completed);
  for (const version of ["ONE", "TWO"]) {
    bench.install({ subagents: [reviewer(version)] });
    turn = bench.send("go", turn);
    problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
    const last = bench.api.requests.filter(isFromSubagent).at(-1);
    const { model, reasoning } = SubagentRequestSchema.parse(last?.body);
    if (model !== SUBAGENT_MODEL || reasoning.effort !== "low") {
      problems.push(`the sub-agent ran with ${model} and ${reasoning.effort}`);
    }
    if (!inputOf(last).includes(`${SUBAGENT_WORDS}-${version}`)) {
      problems.push(`the sub-agent did not read its instructions ${version}`);
    }
    if (!JSON.stringify(bench.api.requests.at(-1)?.body).includes(`DESCRIPTION-${version}`)) {
      problems.push(`the model did not read the description ${version}`);
    }
    if (readSubagentTools(turn) !== "review:done") {
      problems.push(`the user saw "${readSubagentTools(turn)}"`);
    }
    // After a restart, the second version comes to a thread that Codex has not loaded.
    if (version === "ONE") {
      problems.push(...(await bench.restart()).map(({ command }) => `left: ${command}`));
    }
  }
  bench.install({});
  const count = bench.api.requests.filter(isFromSubagent).length;
  turn = bench.send("go", turn);
  problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
  if (bench.api.requests.filter(isFromSubagent).length !== count) {
    problems.push("a sub-agent that is gone still ran");
  }
  if (JSON.stringify(bench.api.requests.map(({ body }) => body)).includes(FORBIDDEN_TOOL)) {
    problems.push(`the model was offered ${FORBIDDEN_TOOL}, which Shepod turns off`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** What the user can read of a sub-agent, and of the one that it starts itself: a message, a failed command. */
async function checkSubagentWork(home: string): Promise<string[]> {
  const agentReplies = [giveTask("outer"), WAIT_FOR_SUBAGENTS];
  // The first request of each sub-agent, then the next ones of the outer one.
  const firstReplies = [runCommand(`echo ${CORE_TOKEN}; exit 3`), { text: ["Inner text"] }];
  const nextReplies = [giveTask("inner"), WAIT_FOR_SUBAGENTS, { text: ["Outer ", "text"] }];
  const bench = await CodexBench.start(home, {
    reply: (request) => {
      let replies: ModelReply[] = agentReplies;
      if (isFromSubagent(request)) {
        // For a command and for any other tool, whose types differ; the word alone is in a tool's help.
        const isFirst = !inputOf(request).includes('call_output","');
        replies = isFirst ? firstReplies : nextReplies;
      }
      return replies.shift() ?? { text: ["Done", "."] };
    },
  });
  bench.install({ subagents: [reviewer("ONE")] });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.completed);
  const outer = turn.events.find((event) => event.kind === AgentEventKind.toolStarted)?.toolUseId;
  const seen: string[] = [];
  for (const event of turn.events) {
    const isStep = "parentToolUseId" in event && event.parentToolUseId === outer;
    if (isStep && event.kind === AgentEventKind.subagentText) {
      seen.push(`text ${event.text}`);
    } else if (isStep && event.kind === AgentEventKind.toolStarted) {
      seen.push(event.name);
    } else if (isStep && event.kind === AgentEventKind.toolFinished) {
      const { output, exitCode } = event.details ?? {};
      seen.push(`end ${event.isError} ${output?.start.trim() ?? ""} ${exitCode ?? ""}`);
    } else if ("parentToolUseId" in event) {
      seen.push(`stranger ${JSON.stringify(event)}`);
    }
  }
  const expected = [
    "command",
    `end true ${HIDDEN_TOKEN} 3`,
    "sub_agent",
    "end false  ",
    "text Outer text",
  ];
  if (!isDeepStrictEqual(seen, expected)) {
    problems.push(`the user saw ${JSON.stringify(seen)}`);
  }
  if (readText(turn.events) !== "Done.") {
    problems.push(`the text of the agent was "${readText(turn.events)}"`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The last tools that this request offers: the history keeps the former ones, which it replaces. */
function lastToolsOf(request: ModelRequest | undefined): string {
  const offers = (request?.body.input ?? []).filter((item) =>
    JSON.stringify(item).startsWith('{"type":"additional_tools"'),
  );
  return JSON.stringify(offers.at(-1) ?? "");
}

/** Sub-agents changed after a message that failed: Codex keeps such a thread apart, and must follow too. */
async function checkSubagentsAfterFailure(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, {
    replies: [{ isRefused: true }, { text: ["Ok"] }, { isRefused: true }, { text: ["Ok"] }],
  });
  bench.install({ subagents: [reviewer("ONE")] });
  let turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.failed);
  bench.install({ subagents: [reviewer("TWO")] });
  turn = bench.send("go", turn);
  problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
  const changed = lastToolsOf(bench.api.requests.at(-1));
  if (changed.includes("DESCRIPTION-ONE") || !changed.includes("DESCRIPTION-TWO")) {
    problems.push("the model was not offered the new sub-agent alone");
  }
  turn = bench.send("go", turn);
  problems.push(...(await findEndProblems(turn, AgentEventKind.failed)));
  bench.install({});
  turn = bench.send("go", turn);
  problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
  if (!inputOf(bench.api.requests.at(-1)).includes(NO_MORE_TOOLS)) {
    problems.push("the model was not told that the sub-agents are gone");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A sub-agent whose command runs when the turn is stopped, or when its agent answers without it. */
async function checkSubagentLeft(home: string, isStopped: boolean): Promise<string[]> {
  const isReleased = Promise.withResolvers<undefined>();
  let agentReplies: ModelReply[] = [
    giveTask(),
    { text: ["I ", "go on"], hold: isReleased.promise },
  ];
  if (isStopped) {
    agentReplies = [giveTask(), WAIT_FOR_SUBAGENTS];
  }
  const bench = await CodexBench.start(home, {
    reply: replyApart(agentReplies, [runCommand(writeEndlessCommand(home))]),
  });
  bench.install({ subagents: [reviewer("ONE")] });
  const turn = bench.send("go");
  await waitFor("the command of the sub-agent", () => isEndlessRunning(home));
  const problems: string[] = [];
  if (isStopped) {
    bench.stop(turn.turnId);
    problems.push(...(await findEndProblems(turn, AgentEventKind.stopped)));
  } else {
    isReleased.resolve(undefined);
    problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
    if (!readText(turn.events).includes("Shepod stopped it")) {
      problems.push("the user does not read that the sub-agent was stopped");
    }
  }
  if (readSubagentTools(turn) !== "review:failed") {
    problems.push(`the user saw "${readSubagentTools(turn)}"`);
  }
  if (await doesEndlessStay(home)) {
    problems.push("the command of the sub-agent still runs after the turn");
  }
  const count = bench.api.requests.filter(isFromSubagent).length;
  await pause(LATE_DELAY_MS);
  if (bench.api.requests.filter(isFromSubagent).length !== count) {
    problems.push("the sub-agent goes on after the turn");
  }
  const next = bench.send("go on", turn);
  problems.push(...(await findEndProblems(next, AgentEventKind.completed)));
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A sub-agent of a sub-agent, whose command runs when the turn is stopped: nothing is left of either. */
async function checkNestedSubagent(home: string): Promise<string[]> {
  const command = writeEndlessCommand(home);
  const agentReplies = [giveTask("outer"), WAIT_FOR_SUBAGENTS];
  const firstReplies = [giveTask("inner"), runCommand(command)];
  const bench = await CodexBench.start(home, {
    reply: (request) => {
      let reply = WAIT_FOR_SUBAGENTS;
      if (!isFromSubagent(request)) {
        reply = agentReplies.shift() ?? { text: ["Done", "."] };
      } else if (!inputOf(request).includes("function_call_output")) {
        // The first request of each: the outer one starts the inner one, which runs the command.
        reply = firstReplies.shift() ?? { text: ["Done", "."] };
      }
      return reply;
    },
  });
  bench.install({ subagents: [reviewer("ONE")] });
  const turn = bench.send("go");
  await waitFor("the command of the inner sub-agent", () => isEndlessRunning(home));
  bench.stop(turn.turnId);
  const problems = await findEndProblems(turn, AgentEventKind.stopped);
  // Codex may say, or not, that the inner one has ended before the end of the turn.
  const isShownRight = ["outer:failed", "inner:failed,outer:failed"].includes(
    readSubagentTools(turn),
  );
  if (!isShownRight) {
    problems.push(`the user saw "${readSubagentTools(turn)}"`);
  }
  if (await doesEndlessStay(home)) {
    problems.push("the command of the inner sub-agent still runs after the turn");
  }
  const count = bench.api.requests.length;
  await pause(LATE_DELAY_MS);
  if (bench.api.requests.length !== count) {
    problems.push("a sub-agent goes on after the turn");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** A sub-agent that never ends reaches the limit of steps of the profile, which its agent alone does not. */
async function checkSubagentSteps(home: string): Promise<string[]> {
  const maxTurns = 5;
  const bench = await CodexBench.start(home, {
    reply: replyApart(
      [giveTask(), WAIT_FOR_SUBAGENTS],
      Array.from({ length: 30 }, () => runCommand("true")),
    ),
  });
  bench.install({ maxTurns, subagents: [reviewer("ONE")] });
  const turn = bench.send("go");
  const problems = await findEndProblems(turn, AgentEventKind.failed);
  const final = await turn.ended;
  if (final.kind !== AgentEventKind.failed || final.message !== STEPS_LIMIT_MESSAGE) {
    problems.push(`the user read ${JSON.stringify(final)}`);
  }
  await pause(LATE_DELAY_MS);
  // Each of the two may have sent its next request before it was interrupted.
  const count = bench.api.requests.length;
  if (count < maxTurns || count > maxTurns + 2) {
    problems.push(`the model was called ${count} times`);
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The files in which Codex keeps the messages of its threads, in this home. */
function listThreadFiles(home: string): string[] {
  const names = readdirSync(join(home, CODEX_FOLDER), { recursive: true, encoding: "utf8" });
  return names.filter((name) => basename(name).startsWith(THREAD_FILE_PREFIX));
}

/**
 * Deletes a conversation, one with a sub-agent, the same after a restart, and one whose thread is lost:
 * Codex keeps no message of them, and those of the other conversation stay.
 */
async function checkDeletion(home: string): Promise<string[]> {
  const problems: string[] = [];
  const uses = Array.from({ length: 2 }, () => [giveTask(), WAIT_FOR_SUBAGENTS, { text: ["Ok"] }]);
  const bench = await CodexBench.start(home, { reply: replyApart(uses.flat(), []) });
  bench.install({ subagents: [reviewer("ONE")] });
  for (const isRestarted of [false, true]) {
    const turn = bench.send("go");
    problems.push(...(await findEndProblems(turn, AgentEventKind.completed)));
    if (listThreadFiles(home).length !== 2) {
      problems.push(`${listThreadFiles(home).length} files before the deletion, instead of 2`);
    }
    if (isRestarted) {
      problems.push(...(await bench.restart()).map(({ command }) => `left: ${command}`));
    }
    await bench.deleteSession(turn.conversationId);
    problems.push(...listThreadFiles(home).map((name) => `left: ${name}`));
  }
  const lost = bench.send("go");
  problems.push(...(await findEndProblems(lost, AgentEventKind.completed)));
  for (const name of listThreadFiles(home)) {
    rmSync(join(home, CODEX_FOLDER, name));
  }
  // Otherwise Codex still has the thread in its memory.
  await bench.restart();
  const kept = bench.send("go");
  problems.push(...(await findEndProblems(kept, AgentEventKind.completed)));
  await bench.deleteSession(lost.conversationId);
  if (listThreadFiles(home).length !== 1) {
    problems.push("the thread of another conversation is gone");
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** What is wrong with the quotas read from the real Codex: their shares, their lengths, their reset times. */
async function checkQuotas(home: string): Promise<string[]> {
  const startedAt = Date.now();
  const bench = await CodexBench.start(home);
  await waitFor("the quotas", () => bench.quotas.length > 0);
  const windows = bench.quotas[0]?.windows ?? [];
  const problems: string[] = [];
  const shares = windows.map(({ minutes, usedPercent }) => [minutes, usedPercent]);
  const expected = Object.values(USED_QUOTAS);
  if (
    !isDeepStrictEqual(
      shares,
      expected.map(({ minutes, percent }) => [minutes, percent]),
    )
  ) {
    problems.push(`the windows were ${JSON.stringify(shares)}`);
  }
  for (const [index, { resetAfterS }] of expected.entries()) {
    const resetsAt = Date.parse(windows[index]?.resetsAt ?? "");
    const isRight = Math.abs(resetsAt - startedAt - resetAfterS * 1_000) < QUOTA_RESET_MARGIN_MS;
    if (!isRight) {
      problems.push(`a window starts again at ${windows[index]?.resetsAt ?? "no known time"}`);
    }
  }
  return [...problems, ...(await findFinalProblems(bench))];
}

/** Everything to check. */
const CASES: Case[] = [
  { name: "quotas of the account", findProblems: checkQuotas },
  { name: "SOUL.md, changed then removed", findProblems: checkSoul },
  { name: "SOUL.md and skill changed during another turn", findProblems: checkChangeDuringTurn },
  { name: "skills, also after a restart", findProblems: checkSkills },
  { name: "skill that codex does not load", findProblems: checkWrongSkill },
  { name: "answer in the last step allowed", findProblems: checkLastStep },
  { name: "turn past its limit of steps", findProblems: checkStepLimit },
  { name: "sub-agents added, changed after a restart, then removed", findProblems: checkSubagents },
  { name: "messages and commands of a sub-agent", findProblems: checkSubagentWork },
  {
    name: "sub-agents changed after a message that failed",
    findProblems: checkSubagentsAfterFailure,
  },
  {
    name: "stop during a command of a sub-agent",
    findProblems: (home) => checkSubagentLeft(home, true),
  },
  {
    name: "answer without waiting for a sub-agent",
    findProblems: (home) => checkSubagentLeft(home, false),
  },
  {
    name: "stop during a command of a sub-agent of a sub-agent",
    findProblems: checkNestedSubagent,
  },
  { name: "sub-agent past the limit of steps", findProblems: checkSubagentSteps },
  { name: "command, then the same conversation after a restart", findProblems: checkResume },
  { name: "image attached to a message", findProblems: checkImage },
  { name: "conversation whose thread is lost", findProblems: checkLostThread },
  { name: "deletion of conversations, also after a restart", findProblems: checkDeletion },
  { name: "stop during a command", findProblems: checkStopDuringCommand },
  {
    name: "stop with a command in the background",
    findProblems: (home) => checkBackgroundCommand(home, true),
  },
  {
    name: "end of a turn with a command in the background",
    findProblems: (home) => checkBackgroundCommand(home, false),
  },
  ...Array.from({ length: ATTEMPTS }, (_, index) => ({
    name: `stop just after the start of the turn (${index + 1})`,
    findProblems: checkEarlyStop,
  })),
  { name: "two questions, the first one without an answer", findProblems: checkQuestions },
  {
    name: "repository with a program to start",
    findProblems: (home) => checkRepository(home, false),
  },
  {
    name: "repository with a program to start, through a link",
    findProblems: (home) => checkRepository(home, true),
  },
  { name: "server added to the settings while codex runs", findProblems: checkAddedServer },
  { name: "other address in the settings while codex runs", findProblems: checkAddedAddress },
  { name: "variables of a command", findProblems: checkEnvironment },
  { name: "tokens in the events and the logs", findProblems: checkTokens },
  { name: "what the commands printed", findProblems: checkCommandDetails },
  { name: "renewal while the model answers", findProblems: checkRenewalDuringAnswer },
  { name: "renewal while a command runs", findProblems: checkRenewalDuringCommand },
  { name: "renewal in progress at the next request", findProblems: checkRenewalDuringRequest },
  { name: "first login, logout and new login while codex runs", findProblems: checkLogins },
  { name: "login already expired at the start", findProblems: checkExpiredLogin },
  { name: "agent stopped during a start that renews", findProblems: checkStopDuringExpiredStart },
  { name: "agent stopped during a start", findProblems: checkStopDuringStart },
  { name: "login server down at the start, login expired", findProblems: checkLoginServerDown },
  {
    name: "other account during a turn, before a renewal",
    findProblems: (home) => checkOtherAccount(home, false),
  },
  {
    name: "other account during a turn and a renewal",
    findProblems: (home) => checkOtherAccount(home, true),
  },
  { name: "agent killed during a command", findProblems: checkKilledAgent },
];

/** The answer of a case to the process that started it. */
const ProblemsSchema = z.array(z.string());

/** Starts a case in a process of its own: it has its own clock and logs, and may be killed. */
function startCase(
  name: string,
  home: string,
  variables: Record<string, string> = {},
): ChildProcess {
  return spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], {
    // Not the variables of whoever runs the check: some may be secrets.
    env: { PATH: process.env["PATH"], [CASE_VARIABLE]: name, [HOME_VARIABLE]: home, ...variables },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
}

/** Runs one case in this process, and sends what is wrong to the process that started it. */
async function runCase(name: string, home: string): Promise<void> {
  // The parent ends everything on Ctrl+C, and nobody else would once it is gone.
  process.on("SIGINT", () => {});
  process.on("disconnect", () => {
    process.exit();
  });
  let problems: string[];
  try {
    const addresses = process.env[VICTIM_VARIABLE];
    if (addresses === undefined) {
      const found = CASES.find((candidate) => candidate.name === name);
      problems = (await found?.findProblems(home)) ?? ["unknown case"];
    } else {
      problems = await runVictim(home, addresses);
    }
  } catch (error: unknown) {
    problems = [String(error)];
  }
  process.send?.(problems, () => {
    process.exit();
  });
}

/** True once the check was asked to stop: no case starts any more. */
let isInterrupted = false;

/** The cases in progress, by home. */
const running = new Map<string, ChildProcess>();

/**
 * Kills this case with all that it started, waits for their end, then deletes its home, even when the
 * processes cannot be listed or do not end. Gives what went wrong; never rejects.
 */
async function clean(home: string, child: ChildProcess): Promise<string[]> {
  const problems: string[] = [];
  let started: RunningProcess[] = [];
  try {
    // Codex has its own group, and the commands may have lost their parent: found by the home.
    const own = listProcesses().filter(({ command }) => command.includes(home));
    started = [...listDescendants(child.pid ?? 0), ...own];
  } catch (error: unknown) {
    // Its Codex then ends by itself, once the case is killed.
    problems.push(String(error));
  }
  // First, so that it starts nothing more.
  child.kill("SIGKILL");
  const hasEnded = (): boolean => child.exitCode !== null || child.signalCode !== null;
  try {
    for (const { pid } of keepRunning(started)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It has just ended.
      }
    }
    // Before the home is deleted: a process that still ends could write in it again.
    await waitFor(
      "the end of the processes",
      () => hasEnded() && keepRunning(started).length === 0,
    );
  } catch (error: unknown) {
    problems.push(String(error));
  }
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  } catch (error: unknown) {
    problems.push(String(error));
  }
  running.delete(home);
  return problems;
}

/** Makes one case in its own process and home, prints its result and says whether it is right. */
async function make(name: string): Promise<boolean> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), HOME_PREFIX)));
  const child = startCase(name, home);
  running.set(home, child);
  const answer = Promise.withResolvers<string[]>();
  child.once("message", (message) => {
    answer.resolve(ProblemsSchema.parse(message));
  });
  // Not "exit", which may come before the answer that the case sent just before it ended.
  child.once("close", (code, signal) => {
    answer.resolve([`ended without an answer: ${code ?? signal ?? ""}`]);
  });
  const timer = setTimeout(() => {
    answer.resolve([`not ended after ${CASE_TIMEOUT_MS} ms`]);
  }, CASE_TIMEOUT_MS);
  const problems = await answer.promise;
  clearTimeout(timer);
  problems.push(...(await clean(home, child)));
  const isRight = problems.length === 0;
  if (isRight) {
    process.stdout.write(`ok     ${name}\n`);
  } else {
    process.stdout.write(`FAIL   ${name}: ${problems.join("; ")}\n`);
  }
  return isRight;
}

/** Makes the cases whose name holds these words, a few at a time; all of them without words. */
async function makeAll(words: string): Promise<void> {
  const waiting = CASES.filter(({ name }) => name.includes(words));
  const count = waiting.length;
  const results: boolean[] = [];

  /** Makes the cases that wait, one after the other. */
  async function work(): Promise<void> {
    let next = waiting.shift();
    while (next !== undefined && !isInterrupted) {
      results.push(await make(next.name));
      next = waiting.shift();
    }
  }

  await Promise.all(Array.from({ length: PARALLEL_CASES }, work));
  const isEverythingRight = count > 0 && results.length === count && !results.includes(false);
  process.exitCode = isEverythingRight ? 0 : 1;
}

const caseName = process.env[CASE_VARIABLE];
const caseHome = process.env[HOME_VARIABLE];
if (caseName !== undefined && caseHome !== undefined) {
  await runCase(caseName, caseHome);
} else {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      // Each case in progress then ends without an answer, and is cleaned as any other.
      isInterrupted = true;
      for (const child of running.values()) {
        child.kill("SIGKILL");
      }
    });
  }
  await makeAll(process.argv[2] ?? "");
}
