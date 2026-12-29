/**
 * Checks with the real Claude Code, and a fake API, that a question of Claude reaches the user, that
 * the model is not called during the wait, and what it reads after it; and that the user can read what a
 * command printed, what a sub-agent does and the quotas, whose format is not documented. Run it after each update of
 * the SDK, with `pnpm --filter @jbwittner/shepod-agent check:questions`; no token nor network is needed.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { type Query, query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  type AgentEvent,
  AgentEventKind,
  type CommandEnd,
  Effort,
  isFinalEvent,
  MessageType,
  type Question,
  QuestionOutcome,
  type QuestionReply,
  type QuotaWindow,
  ReplyKind,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import { NO_QUESTION, NO_TIME_LIMIT, type QuestionTimeout } from "../src/config/config.ts";
import { ClaudeDriver, type ClaudeDriverOptions } from "../src/drivers/claude.ts";
import { QUESTION_TOOL } from "../src/drivers/claude-questions.ts";
import { subagentFiles } from "../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../src/profile/profile-store.ts";
import { TurnRunner } from "../src/turns/turn-runner.ts";
import {
  type ApiRequest,
  FAKE_TOKEN,
  MODEL,
  startApi,
  SUBAGENT_WORDS,
  type ToolUse,
  USED_QUOTAS,
} from "./fake-api.ts";

/** Longest duration of one turn. */
const TURN_TIMEOUT_MS = 40_000;

/** How long the user takes to answer, during which the model must not be called. */
const ANSWER_DELAY_MS = 5_000;

/** How long the user takes to stop the turn. */
const STOP_DELAY_MS = 1_000;

/** Time left after a turn to a request that would still come. */
const LATE_REQUEST_DELAY_MS = 3_000;

/** Seconds a question waits when nobody replies: shorter than an owner may set. */
const SHORT_TIMEOUT_SECONDS = 1;

/** How many times what depends on the order of two events is tried. */
const ATTEMPTS = 5;

/** Turns that run at once: each starts a Claude Code process. */
const PARALLEL_TURNS = 4;

/** A made-up token of the agent for the core, which no event may show. */
const CORE_TOKEN = "made-up-core-Zq7Xw2Vt9Rp4Lm8Kj3Hs6";

/** Text just before the question; its end looks like the token, so the driver holds it back. */
const TEXT_BEFORE = "Let me ask you: sk-ant-oat01-mad";

/** The same text as the user must read it before the question. */
const SHOWN_BEFORE = "Let me ask you: <token>";

/** What the fake model asks the user. */
const ASK: ToolUse = {
  name: QUESTION_TOOL,
  input: {
    questions: [
      {
        question: "Which color?",
        header: "Color",
        multiSelect: false,
        options: [
          { label: "Red", description: "Warm" },
          { label: "Blue", description: "Cold" },
        ],
      },
    ],
  },
  text: TEXT_BEFORE,
};

/** The same question as the user must receive it. */
const ASKED: Question[] = [
  {
    question: "Which color?",
    header: "Color",
    isMultiple: false,
    options: [
      { label: "Red", description: "Warm" },
      { label: "Blue", description: "Cold" },
    ],
  },
];

/** The folder of the dangerous command: at the root, as a system's, but it must not exist. */
const MISSING_SYSTEM_FOLDER = "/shepod-check-no-such-folder";

/** What a turn does, and what the user does during it. */
type Scenario = {
  tools: ToolUse[];
  /** What the sub-agents ask for, in order; none by default. */
  subagentTools?: ToolUse[];
  timeout: QuestionTimeout;
  /** The user's reply, after ANSWER_DELAY_MS. */
  reply?: QuestionReply;
  /** True when the user stops the turn during the question, after STOP_DELAY_MS. */
  isStopped?: boolean;
  /** True when the user stops the turn during the first command of a sub-agent, after STOP_DELAY_MS. */
  isStoppedInSubagent?: boolean;
};

/** What was seen of a turn. */
type Observation = {
  events: AgentEvent[];
  /** Every request to the API. */
  requests: ApiRequest[];
  /** How many of them had come when the question was asked, then when the user acted. */
  requestsWhenAsked: number;
  requestsWhenActed: number;
  /** What the model read as the results of its tools, in its last request. */
  toolResults: string;
  /** The tools announced by Claude Code. */
  tools: string[];
  /** The windows of the last reading of the quotas. */
  quotas: QuotaWindow[];
};

/** A scenario where the fake model asks its question once, to nobody. */
const QUESTION: Scenario = { tools: [ASK], timeout: NO_TIME_LIMIT };

/** The commands of the check of what they print, each with what the user must read of its end. */
const COMMANDS: { command: string; end: CommandEnd }[] = [
  {
    command: `echo ${CORE_TOKEN}; echo careful >&2`,
    end: { output: { start: "<token>\ncareful", omitted: 0, end: "" } },
  },
  {
    command: "echo out; echo careful >&2; exit 3",
    end: { output: { start: "out\ncareful", omitted: 0, end: "" }, exitCode: 3 },
  },
  { command: "true", end: { output: { start: "", omitted: 0, end: "" } } },
];

/** Long commands, that succeed and fail: Claude Code cuts what they print. */
const LONG_COMMANDS = ["seq 1 20000", "seq 1 20000; exit 2"];

/** One thing to check, which gives what is wrong; nothing when all is well. */
type Check = { name: string; findProblems: () => Promise<string[]> };

/** The results of the tools in the messages of a request. */
const ToolResultsSchema = z.array(
  z.looseObject({ content: z.union([z.string(), z.array(z.looseObject({ type: z.string() }))]) }),
);

/** The results of the tools that this request gives to the model, as one text. */
function readToolResults(request: ApiRequest | undefined): string {
  const results: unknown[] = [];
  for (const { content } of ToolResultsSchema.parse(request?.messages ?? [])) {
    if (typeof content !== "string") {
      results.push(...content.filter((block) => block.type === "tool_result"));
    }
  }
  return JSON.stringify(results);
}

/** Waits for this time. */
async function pause(milliseconds: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** The real SDK, sent to this address, which gives the tools that Claude Code announces to this function. */
function watchedSdk(url: string, onTools: (tools: string[]) => void): ClaudeDriverOptions["sdk"] {
  return {
    // Not the real one, which would read the sessions of whoever runs this script.
    getSessionInfo: () => Promise.resolve(undefined),
    query: ({ prompt, options }) => {
      // Added here, since the driver never passes on an address from its environment.
      const env = { ...options?.env, ANTHROPIC_BASE_URL: url };
      const real = query({ prompt, options: { ...options, env } });

      /** Gives the messages of the real SDK, once looked at. */
      async function* watch(): AsyncGenerator<SDKMessage> {
        for await (const message of real) {
          if (message.type === "system" && message.subtype === "init") {
            onTools(message.tools);
          }
          yield message;
        }
      }

      return Object.assign(watch(), {
        interrupt: () => real.interrupt(),
        close: () => {
          real.close();
        },
      }) as unknown as Query;
    },
  };
}

/** Tells whether this is the start of a tool of a sub-agent. */
function isCommandOfSubagent(event: AgentEvent): boolean {
  return event.kind === AgentEventKind.toolStarted && event.parentToolUseId !== undefined;
}

/** Runs this turn with the real runner and driver, and gives what was seen of it. */
async function observe(scenario: Scenario): Promise<Observation> {
  const { timeout, reply, isStopped = false, isStoppedInSubagent = false } = scenario;
  const home = realpathSync(mkdtempSync(join(tmpdir(), "shepod-questions-")));
  const api = await startApi([...scenario.tools], [...(scenario.subagentTools ?? [])]);
  const { requests } = api;
  const seen: Observation = {
    events: [],
    requests,
    requestsWhenAsked: 0,
    requestsWhenActed: 0,
    toolResults: "",
    tools: [],
    quotas: [],
  };
  const turnId = randomUUID();
  const configurationId = "check";
  const profiles = new ProfileStore(home, subagentFiles, "claude-code");
  profiles.install({
    type: MessageType.configuration,
    id: configurationId,
    settings: { effort: Effort.low },
    subagents: [],
    files: [],
  });
  const ended = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    ended.resolve(undefined);
  }, TURN_TIMEOUT_MS);

  /** Does what the user does once the question is shown. */
  async function act(questionId: string): Promise<void> {
    if (reply !== undefined) {
      await pause(ANSWER_DELAY_MS);
      seen.requestsWhenActed = requests.length;
      runner.answer({ type: MessageType.questionAnswer, turnId, questionId, reply });
    } else if (isStopped) {
      await pause(STOP_DELAY_MS);
      seen.requestsWhenActed = requests.length;
      runner.stop(turnId);
    }
  }

  const runner = new TurnRunner({
    driver: new ClaudeDriver({
      token: FAKE_TOKEN,
      otherTokens: [CORE_TOKEN],
      environment: {
        PATH: process.env["PATH"],
        HOME: home,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      },
      sdk: watchedSdk(api.url, (tools) => {
        seen.tools = tools;
      }),
      onQuota: ({ windows }) => {
        seen.quotas = windows;
        return true;
      },
    }),
    home,
    profiles,
    attachments: { receive: () => Promise.resolve([]) },
    missing: () => [],
    questionTimeout: timeout,
    model: MODEL,
    send: ({ event }) => {
      seen.events.push(event);
      if (event.kind === AgentEventKind.questionAsked) {
        seen.requestsWhenAsked = requests.length;
        void act(event.questionId);
      } else if (isStoppedInSubagent && isCommandOfSubagent(event)) {
        setTimeout(() => {
          runner.stop(turnId);
        }, STOP_DELAY_MS);
      } else if (isFinalEvent(event)) {
        ended.resolve(undefined);
      }
    },
  });
  runner.start({
    type: MessageType.turnStart,
    conversationId: randomUUID(),
    turnId,
    text: "go",
    hasHistory: false,
    configurationId,
  });
  await ended.promise;
  clearTimeout(timer);
  if (isStopped) {
    await pause(LATE_REQUEST_DELAY_MS);
  }
  await runner.stopAll();
  api.close();
  rmSync(home, { recursive: true, force: true });
  seen.toolResults = readToolResults(requests.at(-1));
  return seen;
}

/** What is wrong with the way the question was asked: the text before it, its content, the wait. */
function findAskingProblems(seen: Observation): string[] {
  const problems: string[] = [];
  const position = seen.events.findIndex((event) => event.kind === AgentEventKind.questionAsked);
  const asked = seen.events[position];
  if (asked?.kind !== AgentEventKind.questionAsked) {
    problems.push("the question was not asked");
  } else {
    let textBefore = "";
    for (const event of seen.events.slice(0, position)) {
      if (event.kind === AgentEventKind.textDelta) {
        textBefore += event.text;
      }
    }
    if (textBefore !== SHOWN_BEFORE) {
      problems.push(`the text before the question was "${textBefore}"`);
    }
    if (!isDeepStrictEqual(asked.questions, ASKED)) {
      problems.push(`the question was ${JSON.stringify(asked.questions)}`);
    }
  }
  return problems;
}

/** What is wrong with the end of a turn, which must be of this kind after this end of its question. */
function findEndProblems(
  { events }: Observation,
  kind: AgentEvent["kind"],
  outcome: string,
): string[] {
  const problems: string[] = [];
  const closed = events.find((event) => event.kind === AgentEventKind.questionClosed);
  if (closed?.outcome !== outcome) {
    problems.push(`the question ended as ${closed?.outcome ?? "nothing"}`);
  }
  const last = events.at(-1);
  if (last?.kind !== kind) {
    problems.push(`the turn ended with ${JSON.stringify(last)}`);
  }
  return problems;
}

/** What is wrong with a turn where the user gives this reply, of which the model must read these words. */
async function checkReply(reply: QuestionReply, words: string): Promise<string[]> {
  const seen = await observe({ ...QUESTION, reply });
  const problems = [
    ...findAskingProblems(seen),
    ...findEndProblems(seen, AgentEventKind.completed, QuestionOutcome.answered),
  ];
  if (seen.requestsWhenActed !== seen.requestsWhenAsked) {
    problems.push("the model was called during the wait");
  }
  if (seen.requests.length <= seen.requestsWhenActed) {
    problems.push("the model was not called after the reply");
  }
  if (!seen.toolResults.includes(words)) {
    problems.push(`the model read ${seen.toolResults}`);
  }
  return problems;
}

/** What is wrong with a turn where nobody replies. */
async function checkTimeout(): Promise<string[]> {
  const seen = await observe({ ...QUESTION, timeout: SHORT_TIMEOUT_SECONDS });
  const problems = [
    ...findAskingProblems(seen),
    ...findEndProblems(seen, AgentEventKind.completed, QuestionOutcome.timedOut),
  ];
  if (!seen.toolResults.includes("Nobody replied in time. Decide alone")) {
    problems.push(`the model read ${seen.toolResults}`);
  }
  return problems;
}

/** What is wrong with a turn stopped during the wait, whose model would ask again if it were called. */
async function checkStop(): Promise<string[]> {
  const seen = await observe({ ...QUESTION, tools: [ASK, ASK], isStopped: true });
  const problems = [
    ...findAskingProblems(seen),
    ...findEndProblems(seen, AgentEventKind.stopped, QuestionOutcome.cancelled),
  ];
  if (seen.requests.length !== seen.requestsWhenAsked) {
    problems.push(`${seen.requests.length - seen.requestsWhenAsked} more requests to the model`);
  }
  return problems;
}

/** What is wrong with the quotas read during a turn: both windows, their shares and their reset times. */
async function checkQuotas(): Promise<string[]> {
  const { quotas } = await observe({ tools: [], timeout: NO_QUESTION });
  const problems: string[] = [];
  const shares = quotas.map(({ minutes, usedPercent }) => [minutes, usedPercent]);
  const expected = [
    [300, USED_QUOTAS.fiveHours],
    [10_080, USED_QUOTAS.sevenDays],
  ];
  if (!isDeepStrictEqual(shares, expected)) {
    problems.push(`the windows were ${JSON.stringify(shares)}`);
  }
  if (quotas.some(({ resetsAt }) => resetsAt === undefined)) {
    problems.push("a window has no reset time");
  }
  return problems;
}

/** What is wrong with the tools of an agent that can ask, compared with one that cannot. */
async function checkTools(): Promise<string[]> {
  const silent = await observe({ tools: [], timeout: NO_QUESTION });
  const asking = await observe({ tools: [], timeout: NO_TIME_LIMIT });
  const gained = asking.tools.filter((tool) => !silent.tools.includes(tool));
  const lost = silent.tools.filter((tool) => !asking.tools.includes(tool));
  const problems: string[] = [];
  if (silent.tools.length === 0) {
    problems.push("proves nothing: Claude Code announced no tool");
  }
  if (!isDeepStrictEqual(gained, [QUESTION_TOOL])) {
    problems.push(`gained ${gained.join(", ")}`);
  }
  if (lost.length > 0) {
    problems.push(`lost ${lost.join(", ")}`);
  }
  return problems;
}

/** What is wrong with the refusal of a dangerous command, for which Claude Code asks an approval. */
async function checkDangerousCommand(): Promise<string[]> {
  const problems: string[] = [];
  if (existsSync(MISSING_SYSTEM_FOLDER)) {
    problems.push(`not tried: ${MISSING_SYSTEM_FOLDER} exists`);
  } else {
    const input = { command: `rm -rf ${MISSING_SYSTEM_FOLDER}`, description: "x" };
    const seen = await observe({ ...QUESTION, tools: [{ name: "Bash", input }] });
    // Without these words, the command may have run: it says nothing when the folder is missing.
    if (!seen.toolResults.includes("Nobody can approve this here.")) {
      problems.push(`the model read ${seen.toolResults}`);
    }
    if (seen.events.at(-1)?.kind !== AgentEventKind.completed) {
      problems.push("the turn did not go on");
    }
  }
  return problems;
}

/** The reply that takes one choice. */
const CHOICES: QuestionReply = { kind: ReplyKind.choices, choices: [[0]] };

/** The reply that is an ordinary message. */
const MESSAGE: QuestionReply = { kind: ReplyKind.message, text: "Whatever is cheapest" };

/** How the model reads the choice above. */
const CHOICE_WORDS = String.raw`\"Which color?\"=\"Red\"`;

/** What is wrong with what the user can read of the commands and of what they printed. */
async function checkCommandDetails(): Promise<string[]> {
  const commands = [...COMMANDS.map(({ command }) => command), ...LONG_COMMANDS];
  const { events } = await observe({
    tools: commands.map((command) => ({ name: "Bash", input: { command, description: "check" } })),
    timeout: NO_QUESTION,
  });
  const problems: string[] = [];
  const started = events.filter((event) => event.kind === AgentEventKind.toolStarted);
  const finished = events.filter((event) => event.kind === AgentEventKind.toolFinished);
  for (const [index, command] of commands.entries()) {
    const shown = started[index]?.details?.command?.start;
    if (shown !== command.replace(CORE_TOKEN, "<token>")) {
      problems.push(`the command "${command}" was ${JSON.stringify(shown)}`);
    }
    const given = finished[index]?.details;
    const expected = COMMANDS[index]?.end;
    let isRight = given?.isOutputCut === true;
    if (expected !== undefined) {
      isRight = isDeepStrictEqual(given, expected);
    }
    if (!isRight) {
      problems.push(`the end of "${command}" was ${JSON.stringify(given).slice(0, 200)}`);
    }
  }
  return problems;
}

/** The start of a sub-agent with this name, whose requests the fake API recognizes. */
function startSubagent(description: string): ToolUse {
  const prompt = `${SUBAGENT_WORDS} ${CORE_TOKEN}`;
  return { name: "Agent", input: { description, prompt, subagent_type: "general-purpose" } };
}

/** One use of Bash by the fake model, after this text if there is one. */
function useBash(command: string, text?: string): ToolUse {
  const tool: ToolUse = { name: "Bash", input: { command, description: "check" } };
  if (text !== undefined) {
    tool.text = text;
  }
  return tool;
}

/** What is wrong with what the user can read of a sub-agent, and of the one that it starts itself. */
async function checkSubagent(): Promise<string[]> {
  const { events } = await observe({
    tools: [startSubagent("outer")],
    subagentTools: [
      useBash(`echo ${CORE_TOKEN}`, "I look."),
      useBash("echo out; exit 3"),
      useBash("seq 1 20000"),
      startSubagent("inner"),
      useBash("echo hidden", "hidden"),
    ],
    timeout: NO_QUESTION,
  });
  const seen: string[] = [];
  const outerId = events.find((event) => event.kind === AgentEventKind.toolStarted)?.toolUseId;
  for (const event of events) {
    const isStep = "parentToolUseId" in event && event.parentToolUseId === outerId;
    if (isStep && event.kind === AgentEventKind.subagentText) {
      seen.push(`${event.isTask ? "task" : "text"} ${event.text}`);
    } else if (isStep && event.kind === AgentEventKind.toolStarted) {
      seen.push(`${event.name} ${event.summary}`);
    } else if (isStep && event.kind === AgentEventKind.toolFinished) {
      const { output, exitCode, isOutputCut } = event.details ?? {};
      if (isOutputCut === true && output?.start.startsWith("1\n2\n") === true) {
        seen.push("end cut");
      } else {
        seen.push(`end ${output?.start ?? ""} ${exitCode ?? ""}`);
      }
    } else if ("parentToolUseId" in event) {
      seen.push(`stranger ${JSON.stringify(event)}`);
    }
  }
  const expected = [
    `task ${SUBAGENT_WORDS} <token>`,
    "text I look.",
    "Bash echo <token>",
    "end <token> ",
    "Bash echo out; exit 3",
    "end out 3",
    "Bash seq 1 20000",
    "end cut",
    "Agent inner",
    "end  ",
    "text done",
  ];
  const problems: string[] = [];
  if (!isDeepStrictEqual(seen, expected)) {
    problems.push(`the user saw ${JSON.stringify(seen)}`);
  }
  if (events.at(-1)?.kind !== AgentEventKind.completed) {
    problems.push(`the turn ended with ${JSON.stringify(events.at(-1))}`);
  }
  return problems;
}

/** What is wrong with a turn stopped during a command of a sub-agent: its end holds no words for Claude. */
async function checkStopInSubagent(): Promise<string[]> {
  const { events } = await observe({
    tools: [startSubagent("outer")],
    subagentTools: [useBash("sleep 30")],
    timeout: NO_QUESTION,
    isStoppedInSubagent: true,
  });
  const problems: string[] = [];
  for (const event of events) {
    const details = event.kind === AgentEventKind.toolFinished ? event.details : undefined;
    if (details?.output !== undefined || details?.error !== undefined) {
      problems.push(`the user saw ${JSON.stringify(event)}`);
    }
  }
  if (!events.some(isCommandOfSubagent)) {
    problems.push("proves nothing: the sub-agent ran no command");
  }
  if (events.at(-1)?.kind !== AgentEventKind.stopped) {
    problems.push(`the turn ended with ${JSON.stringify(events.at(-1))}`);
  }
  return problems;
}

/** Everything to check. */
const CHECKS: Check[] = [
  { name: "quotas of the subscription", findProblems: checkQuotas },
  { name: "what the commands printed", findProblems: checkCommandDetails },
  { name: "what a sub-agent does", findProblems: checkSubagent },
  { name: "stop during a command of a sub-agent", findProblems: checkStopInSubagent },
  {
    name: "choices, after a wait without a request",
    findProblems: () => checkReply(CHOICES, CHOICE_WORDS),
  },
  {
    name: "ordinary message, after a wait without a request",
    findProblems: () => checkReply(MESSAGE, MESSAGE.text),
  },
  ...Array.from({ length: ATTEMPTS }, (_, index) => ({
    name: `end of the wait, text shown before the question (${index + 1})`,
    findProblems: checkTimeout,
  })),
  ...Array.from({ length: ATTEMPTS }, (_, index) => ({
    name: `stop during the wait, without another request (${index + 1})`,
    findProblems: checkStop,
  })),
  {
    name: "tools gained by an agent that can ask",
    findProblems: checkTools,
  },
  { name: "dangerous command refused", findProblems: checkDangerousCommand },
];

/** Writes one line of the results. */
function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

// The agent's own lines would be mixed with the results; its warnings and errors help on stderr.
console.log = (line: string): void => {
  if (!line.includes('"level":"info"')) {
    console.error(line);
  }
};

const waiting = [...CHECKS];
const results: boolean[] = [];

/** Makes the checks that wait, one after the other, and prints their results. */
async function work(): Promise<void> {
  let check = waiting.shift();
  while (check !== undefined) {
    const problems = await check.findProblems();
    const isRight = problems.length === 0;
    if (isRight) {
      print(`ok     ${check.name}`);
    } else {
      print(`FAIL   ${check.name}: ${problems.join("; ")}`);
    }
    results.push(isRight);
    check = waiting.shift();
  }
}

await Promise.all(Array.from({ length: PARALLEL_TURNS }, work));
const isEverythingRight = results.length === CHECKS.length && results.every((isRight) => isRight);
process.exitCode = isEverythingRight ? 0 : 1;
