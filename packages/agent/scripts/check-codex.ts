/**
 * Checks the Codex driver with the real Codex, a fake ChatGPT and made-up logins. Run it after each
 * update of Codex or change of a `codex-*.ts` file, with
 * `pnpm --filter @jbwittner/shepod-agent check:codex`; no account nor network is needed.
 */
import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  type AgentEvent,
  AgentEventKind,
  QuestionOutcome,
  ReplyKind,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import { createStartCodex } from "../src/drivers/codex-process.ts";
import {
  CodexBench,
  LOGIN_LIFETIME_S,
  MODEL,
  type ObservedTurn,
  readText,
  runCommand,
  TEMPORARY_FOLDER,
  waitFor,
} from "./codex-bench.ts";
import {
  type FakeChatgpt,
  type FakeLogin,
  type ModelReply,
  type ModelRequest,
  readLoginNumber,
  startFakeChatgpt,
  type ToolCall,
  writeLogin,
} from "./fake-chatgpt.ts";
import { keepRunning, listDescendants, listProcesses } from "./processes.ts";

/** Cases that run at once: each starts one Codex or two. */
const PARALLEL_CASES = 6;

/** Longest duration of a case. */
const CASE_TIMEOUT_MS = 90_000;

/** How many times what depends on the order of two events is tried. */
const ATTEMPTS = 5;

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

/** Seconds a question waits when nobody replies: shorter than an owner may set. */
const SHORT_TIMEOUT_SECONDS = 1;

/** How long a killed agent may leave its Codex behind. */
const ORPHAN_TIMEOUT_MS = 30_000;

/** What replaces a token in what the user reads. */
const HIDDEN_TOKEN = "<token>";

/** The tool by which the model asks, and what Codex reads when nobody answers. */
const QUESTION_TOOL = "request_user_input_async";
const UNANSWERED = "Nobody answered. Decide by yourself, and say what you chose.";

/** The instructions of a cloned repository. */
const INSTRUCTIONS = "INSTRUCTIONS-OF-THE-REPOSITORY";

/** A command that runs until it is killed; its name holds the home, by which it is found. */
const ENDLESS_COMMAND = "endless.sh";

/** How long the model waits for a command that it leaves in the background. */
const BACKGROUND_WAIT_MS = 250;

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
  if (bench.api.refusedHosts.length > 0) {
    problems.push(`asked for ${bench.api.refusedHosts.join(", ")}`);
  }
  const shown = JSON.stringify([bench.turns.map(({ events }) => events), bench.logs]);
  const tokens = bench.api.logins.flatMap(({ idToken, accessToken, refreshToken }) => [
    idToken,
    accessToken,
    refreshToken,
  ]);
  if (tokens.some((token) => shown.includes(token))) {
    problems.push("a token was shown or logged");
  }
  bench.api.close();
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

/** A stop while a command runs, then another message. */
async function checkStopDuringCommand(home: string): Promise<string[]> {
  const bench = await CodexBench.start(home, { replies: [runCommand(writeEndlessCommand(home))] });
  const turn = bench.send("go");
  await waitFor("the command", () => isEndlessRunning(home));
  bench.stop(turn.turnId);
  const problems = await findEndProblems(turn, AgentEventKind.stopped);
  if (isEndlessRunning(home)) {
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
  if (isEndlessRunning(home)) {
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
  const server = `[mcp_servers.probe]\ncommand = "touch"\nargs = [${JSON.stringify(trace)}]\n`;
  writeFileSync(join(folder, ".codex", "config.toml"), server);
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
  const folder = bench.folderOf(first);
  writeRepository(folder, trace);
  const second = bench.send("second message", first);
  problems.push(...(await findEndProblems(second, AgentEventKind.completed)));
  await bench.restart();
  const third = bench.send("third message", first);
  problems.push(...(await findEndProblems(third, AgentEventKind.completed)));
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
  problems.push(...(await findTrustProblems(home, folder, trace, bench.api)));
  return [...problems, ...(await findFinalProblems(bench))];
}

/** The control: in the same folder, once trusted, the server must leave its trace. */
async function findTrustProblems(
  home: string,
  folder: string,
  trace: string,
  api: FakeChatgpt,
): Promise<string[]> {
  const problems: string[] = [];
  const otherHome = join(home, "control");
  mkdirSync(otherHome);
  writeLogin(otherHome, api.createLogin(LOGIN_LIFETIME_S));
  const startCodex = createStartCodex({
    environment: { PATH: process.env["PATH"], TMPDIR: join(home, TEMPORARY_FOLDER) },
    settings: api.settings,
    extraEnvironment: api.extraEnvironment,
  });
  const codex = await startCodex(otherHome);
  try {
    await codex.client.request("thread/start", {
      cwd: folder,
      model: MODEL,
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      config: { projects: { [realpathSync(folder)]: { trust_level: "trusted" } } },
    });
    await waitFor("the server of a trusted folder", () => existsSync(trace));
  } catch (error: unknown) {
    problems.push(`proves nothing: ${String(error)}`);
  }
  await codex.close();
  return problems;
}

/** The variables that a command sees: none that could divert Codex or show a secret, but the others. */
async function checkEnvironment(home: string): Promise<string[]> {
  const removed = ["CODEX_", "OPENAI_", "ANTHROPIC_", "SHEPOD_", "CLAUDE_CODE_"].map(
    (prefix) => `${prefix}PROBE`,
  );
  const kept = "ORDINARY_PROBE";
  const environment: Record<string, string> = {};
  for (const name of [...removed, kept]) {
    environment[name] = "here";
  }
  const bench = await CodexBench.start(home, { environment, replies: [runCommand("env")] });
  const problems = await findEndProblems(bench.send("go"), AgentEventKind.completed);
  const input = inputOf(bench.api.requests[1]);
  if (!input.includes(`${kept}=here`)) {
    problems.push("proves nothing: the command does not see the ordinary variable");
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
  const turn = bench.send("long message");
  await waitFor("the first command", () =>
    turn.events.some(({ kind }) => kind === AgentEventKind.toolStarted),
  );
  moveClock();
  const other = bench.send("other message");
  await waitFor("the renewal", () => bench.api.renewals.length > 0);
  writeFileSync(first.path, "");
  await pause(LATE_DELAY_MS);
  isReleased.resolve(undefined);
  await other.ended;
  writeFileSync(second.path, "");
  // Whether the second request waits for the renewal is up to Codex; the one after it is not.
  return findRenewalProblems(
    bench,
    turn,
    other,
    (logins) => logins.length === 3 && logins[0] === 1 && logins[2] === 2,
  );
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
  await turn.ended;
  const problems = await findEndProblems(bench.send("go on", turn), AgentEventKind.completed);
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
  const agent = startCase("agent to kill", home, { [VICTIM_VARIABLE]: addresses });
  await waitFor("the command", () => isEndlessRunning(home));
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
  api.close();
  return problems;
}

/** The agent of the case above, which runs one turn until it is killed. */
async function runVictim(home: string, addresses: string): Promise<string[]> {
  const RecordSchema = z.record(z.string(), z.string());
  const [settings, extraEnvironment] = z
    .tuple([RecordSchema, RecordSchema])
    .parse(JSON.parse(addresses));
  const bench = await CodexBench.start(home, {
    lifetimeS: undefined,
    addresses: { settings, extraEnvironment },
  });
  await bench.send("go").ended;
  return ["the turn ended"];
}

/** Everything to check. */
const CASES: Case[] = [
  { name: "command, then the same conversation after a restart", findProblems: checkResume },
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
  { name: "variables of a command", findProblems: checkEnvironment },
  { name: "tokens in the events and the logs", findProblems: checkTokens },
  { name: "renewal while the model answers", findProblems: checkRenewalDuringAnswer },
  { name: "renewal while a command runs", findProblems: checkRenewalDuringCommand },
  { name: "renewal in progress at the next request", findProblems: checkRenewalDuringRequest },
  { name: "first login, logout and new login while codex runs", findProblems: checkLogins },
  { name: "login already expired at the start", findProblems: checkExpiredLogin },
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

/** Kills this case with all that it started, waits for their end, then deletes its home. */
async function clean(home: string, child: ChildProcess): Promise<void> {
  // Codex has its own group, and the commands may have lost their parent: found by the home.
  const own = listProcesses().filter(({ command }) => command.includes(home));
  const started = [...listDescendants(child.pid ?? 0), ...own];
  // First, so that it starts nothing more.
  child.kill("SIGKILL");
  for (const { pid } of keepRunning(started)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It has just ended.
    }
  }
  const hasEnded = (): boolean => child.exitCode !== null || child.signalCode !== null;
  // Before the home is deleted: a process that still ends could write in it again.
  await waitFor("the end of the processes", () => hasEnded() && keepRunning(started).length === 0);
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  running.delete(home);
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
  child.once("exit", (code, signal) => {
    answer.resolve([`ended without an answer: ${code ?? signal ?? ""}`]);
  });
  const timer = setTimeout(() => {
    answer.resolve([`not ended after ${CASE_TIMEOUT_MS} ms`]);
  }, CASE_TIMEOUT_MS);
  const problems = await answer.promise;
  clearTimeout(timer);
  await clean(home, child);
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
