import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent, Question, QuotaReading } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accountFingerprint } from "../../../src/drivers/account-fingerprint.ts";
import { ClaudeDriver } from "../../../src/drivers/claude.ts";
import { updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import type { DriverTurn } from "../../../src/turns/agent-driver.ts";
import { withAttachmentList } from "../../../src/turns/attachment-text.ts";
import {
  assistantMessage,
  CLAUDE_QUESTION,
  CLAUDE_TOKEN,
  claudeMessage,
  type ClaudeScript,
  CORE_TOKEN,
  FakeClaudeSdk,
  FIRST,
  leaksOf,
  MESSAGE_START,
  profileFile,
  QUESTION,
  readRecording,
  receivedFile,
  receivedImage,
  resultMessage,
  SETTINGS,
  settle,
  spyOnLogs,
  temporaryHome,
  textDelta,
} from "../../helpers.ts";

const TURN: DriverTurn = {
  conversationId: FIRST.conversationId,
  text: "Hello",
  model: "claude-sonnet-5-6",
  hasHistory: false,
  folder: "/home/node/sessions/one",
};

/** Where the held messages of the recording "stopped" start: the result of the interrupted tool. */
const STOPPED_HOLD = readRecording("stopped").findIndex((message) => message.type === "user");

/** A turn being run on a fake SDK, with what it gave so far. */
type TestTurn = {
  claude: FakeClaudeSdk;
  controller: AbortController;
  events: AgentEvent[];
  /** The readings of the quotas that the driver gave. */
  quotas: QuotaReading[];
  /** Whether the driver's iteration has ended. */
  isOver(): boolean;
};

/** Runs a turn on this script and collects its events; a driver that throws fails the test. */
function run(
  script: ClaudeScript,
  {
    turn = TURN,
    hasSession = false,
    isQuotaRefused = false,
  }: { turn?: DriverTurn; hasSession?: boolean; isQuotaRefused?: boolean } = {},
): TestTurn {
  const claude = new FakeClaudeSdk(script);
  claude.hasSession = hasSession;
  const environment = {
    PATH: "/bin",
    CLAUDE_CONFIG_DIR: "/config",
    ANTHROPIC_API_KEY: "key",
    ANTHROPIC_AUTH_TOKEN: "auth",
    SHEPOD_AGENT_NAME: "demo",
  };
  const quotas: QuotaReading[] = [];
  const driver = new ClaudeDriver({
    token: CLAUDE_TOKEN,
    otherTokens: [CORE_TOKEN],
    environment,
    sdk: claude.sdk,
    onQuota: (reading) => {
      quotas.push(reading);
      if (isQuotaRefused) {
        throw new Error(`refused: ${reading.account}`);
      }
      return true;
    },
  });
  const controller = new AbortController();
  const events: AgentEvent[] = [];
  let isOver = false;

  /** Reads the turn until its end. */
  async function collect(): Promise<void> {
    for await (const event of driver.runTurn(turn, controller.signal)) {
      events.push(event);
    }
    isOver = true;
  }

  void collect();
  return { claude, controller, events, quotas, isOver: () => isOver };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  // Whatever the turn, the driver leaves no timer behind.
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ClaudeDriver.runTurn", () => {
  it("asks Claude in the conversation's folder, without permissions nor questions", async () => {
    const { claude } = run({ messages: readRecording("text") });
    await settle();
    expect(claude.calls).toHaveLength(1);
    expect(claude.calls[0]?.options).toMatchObject({
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      model: TURN.model,
      settingSources: ["project"],
      systemPrompt: { type: "preset", preset: "claude_code" },
      disallowedTools: [
        "Monitor",
        "Workflow",
        "CronCreate",
        "ScheduleWakeup",
        "EnterPlanMode",
        "ExitPlanMode",
        "AskUserQuestion",
      ],
      includePartialMessages: true,
      cwd: TURN.folder,
    });
    expect(claude.calls[0]?.options).not.toHaveProperty("canUseTool");
    expect(claude.calls[0]?.prompts).toEqual([
      { type: "user", message: { role: "user", content: "Hello" }, parent_tool_use_id: null },
    ]);
  });

  it("shows the images to Claude before the text, and names every file after it", async () => {
    const folder = temporaryHome();
    const path = join(folder, "one.png");
    writeFileSync(path, "image");
    const attachments = [
      receivedImage({ path }),
      receivedImage({ path: "/files/large.png", width: 5000 }),
      receivedFile(),
    ];
    const { claude } = run({ messages: [resultMessage()] }, { turn: { ...TURN, attachments } });
    await settle();
    const data = Buffer.from("image").toString("base64");
    expect(claude.calls[0]?.prompts.map(({ message }) => message.content)).toEqual([
      [
        { type: "image", source: { type: "base64", media_type: "image/png", data } },
        { type: "text", text: withAttachmentList(TURN.text, attachments) },
      ],
    ]);
  });

  it("gives Claude a plain text when no file is an image that it can see", async () => {
    const attachments = [receivedFile()];
    const { claude } = run({ messages: [resultMessage()] }, { turn: { ...TURN, attachments } });
    await settle();
    expect(claude.calls[0]?.prompts.map(({ message }) => message.content)).toEqual([
      withAttachmentList(TURN.text, attachments),
    ]);
  });

  it("hides the token for the core in a command, in its output and in a question", async () => {
    const asked: unknown[] = [];
    const { claude, events } = run(
      {
        messages: [
          assistantMessage([
            { type: "tool_use", id: "one", name: "Bash", input: { command: `echo ${CORE_TOKEN}` } },
          ]),
          claudeMessage({
            type: "user",
            message: { role: "user", content: [{ type: "tool_result", tool_use_id: "one" }] },
            tool_use_result: { stdout: CORE_TOKEN, stderr: "" },
          }),
          resultMessage(),
        ],
      },
      {
        turn: {
          ...TURN,
          ask: (questions) => {
            asked.push(questions);
            return Promise.resolve({ outcome: "timed_out" });
          },
        },
      },
    );
    await settle();
    const question = { question: CORE_TOKEN, header: "", multiSelect: false, options: [] };
    const { signal } = new AbortController();
    const call = claude.calls[0]?.options.canUseTool?.(
      "AskUserQuestion",
      { questions: [question] },
      { signal, toolUseID: "tool-1", requestId: "r" },
    );
    await vi.runAllTimersAsync();
    await call;
    const [finished] = events.filter((event) => event.kind === "tool_finished");
    expect(finished?.details?.output?.start).toBe("<token>");
    expect(asked).toMatchObject([[{ question: "<token>" }]]);
    expect(leaksOf(JSON.stringify([events, asked]), [CORE_TOKEN])).toEqual([]);
    // It is not one of Claude's variables.
    expect(JSON.stringify(claude.calls[0]?.options.env)).not.toContain(CORE_TOKEN);
  });

  it("lets Claude ask when the turn can", async () => {
    const profile = {
      settings: SETTINGS,
      soul: undefined,
      subagents: [],
      folder: "/home/node/.shepod/profile",
    };
    const ask: DriverTurn["ask"] = () => Promise.resolve({ outcome: "timed_out" });
    const messages = readRecording("text");
    const { claude } = run({ messages }, { turn: { ...TURN, profile, ask } });
    await settle();
    const options = claude.calls[0]?.options;
    expect(options?.canUseTool).toBeTypeOf("function");
    expect(options?.disallowedTools).not.toContain("AskUserQuestion");
  });

  it("gives the text that comes before a question before asking it, then the answer to Claude", async () => {
    const givenBefore: AgentEvent[] = [];
    const asked: Question[][] = [];
    const ask: DriverTurn["ask"] = (questions) => {
      asked.push(questions);
      givenBefore.push(...events);
      const reply = { kind: "choices" as const, choices: [[1]] };
      return Promise.resolve({ outcome: "answered", reply });
    };
    const question = {
      type: "tool_use",
      id: "tool-1",
      name: "AskUserQuestion",
      input: CLAUDE_QUESTION,
    };
    const result = { type: "tool_result", tool_use_id: "tool-1", content: "x" };
    const messages = [
      MESSAGE_START,
      textDelta(`I hesitate: ${CLAUDE_TOKEN.slice(0, 20)}`),
      assistantMessage([question]),
      claudeMessage({ type: "user", message: { content: [result] } }),
      resultMessage(),
    ];
    const { claude, events } = run({ messages, askBefore: 1 }, { turn: { ...TURN, ask } });
    await settle();
    await settle();

    expect(asked).toEqual([[QUESTION]]);
    expect(givenBefore).toEqual([
      { kind: "text_delta", text: "I hesitate: " },
      { kind: "text_delta", text: "<token>" },
    ]);
    expect(claude.calls[0]?.permission).toEqual({
      behavior: "allow",
      updatedInput: { ...CLAUDE_QUESTION, answers: { "Which database?": "SQLite" } },
    });
    expect(events.at(-1)).toEqual({ kind: "completed" });
  });

  it("applies the profile of the turn", async () => {
    const profile = {
      settings: SETTINGS,
      soul: "Be kind.",
      subagents: [],
      folder: "/home/node/.shepod/profile",
    };
    const { claude } = run({ messages: readRecording("text") }, { turn: { ...TURN, profile } });
    await settle();
    expect(claude.calls[0]?.options).toMatchObject({
      model: TURN.model,
      settingSources: ["project"],
      systemPrompt: { append: "Be kind." },
      plugins: [{ type: "local", path: profile.folder }],
      cwd: TURN.folder,
    });
  });

  it("fails, before any answer, when Claude Code did not load what is installed", async () => {
    const folder = updateProfileFolder(temporaryHome(), undefined, [
      profileFile("skills/java/SKILL.md", "---\nname: java\n---\n"),
      profileFile("skills/sql/SKILL.md", "---\nname: sql\n---\n"),
      profileFile("agents/reviewer.md", "---\nname: reviewer\n---\n"),
    ]);
    const profile = {
      settings: SETTINGS,
      soul: undefined,
      subagents: [],
      folder,
    };
    const messages = [
      claudeMessage({ type: "system", subtype: "init", skills: ["profile:java"], agents: [] }),
      ...readRecording("text").slice(1),
    ];
    const { events, isOver } = run({ messages }, { turn: { ...TURN, profile } });
    await settle();

    expect(events).toEqual([
      {
        kind: "failed",
        message:
          "Claude Code did not load a part of the profile: skill profile:sql, sub-agent profile:reviewer.",
      },
    ]);
    expect(isOver()).toBe(true);
  });

  it("answers when Claude Code loaded everything that is installed", async () => {
    const folder = updateProfileFolder(temporaryHome(), undefined, [
      profileFile("skills/java/SKILL.md", "---\nname: java\n---\n"),
    ]);
    const profile = {
      settings: SETTINGS,
      soul: undefined,
      subagents: [],
      folder,
    };
    const messages = [
      claudeMessage({ type: "system", subtype: "init", skills: ["profile:java", "debug"] }),
      ...readRecording("text").slice(1),
    ];
    const { events } = run({ messages }, { turn: { ...TURN, profile } });
    await settle();

    expect(events.at(-1)).toEqual({ kind: "completed" });
  });

  it("gives Claude the token, and no other credential nor Shepod's variables", async () => {
    const { claude } = run({ messages: readRecording("text") });
    await settle();
    expect(claude.calls[0]?.options.env).toEqual({
      PATH: "/bin",
      CLAUDE_CONFIG_DIR: "/config",
      CLAUDE_CODE_OAUTH_TOKEN: CLAUDE_TOKEN,
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    });
  });

  it("creates the session with the conversation's id when it does not exist", async () => {
    const { claude, events } = run({ messages: readRecording("text") });
    await settle();
    expect(claude.askedSessions).toEqual([{ id: TURN.conversationId, dir: TURN.folder }]);
    expect(claude.calls[0]?.options).toMatchObject({ sessionId: TURN.conversationId });
    expect(claude.calls[0]?.options).not.toHaveProperty("resume");
    expect(events).not.toContainEqual({ kind: "context_lost" });
  });

  it.each([true, false])(
    "resumes the session when it exists, with a history or not (%s)",
    async (hasHistory) => {
      const { claude, events } = run(
        { messages: readRecording("resumed") },
        { turn: { ...TURN, hasHistory }, hasSession: true },
      );
      await settle();
      expect(claude.calls[0]?.options).toMatchObject({ resume: TURN.conversationId });
      expect(claude.calls[0]?.options).not.toHaveProperty("sessionId");
      expect(events).not.toContainEqual({ kind: "context_lost" });
      expect(events.at(-1)).toEqual({ kind: "completed" });
    },
  );

  it("says first that the context is lost when a conversation with history has no session", async () => {
    const { claude, events } = run(
      { messages: readRecording("text") },
      { turn: { ...TURN, hasHistory: true } },
    );
    await settle();
    expect(events[0]).toEqual({ kind: "context_lost" });
    expect(claude.calls[0]?.options).toMatchObject({ sessionId: TURN.conversationId });
    expect(events.at(-1)).toEqual({ kind: "completed" });
  });

  it("keeps Claude's input open until the result, then closes it and ends", async () => {
    const { claude, isOver } = run({ messages: readRecording("text") });
    await settle();
    expect(claude.calls[0]).toMatchObject({
      wasInputOpenAtResult: true,
      isInputOpen: false,
      hasEnded: true,
    });
    expect(isOver()).toBe(true);
  });

  it("gives each event as it comes", async () => {
    const messages = [MESSAGE_START, textDelta("Hel"), textDelta("lo"), resultMessage()];
    const { controller, events } = run({ messages, holdBefore: 2 });
    await settle();
    expect(events).toEqual([{ kind: "text_delta", text: "Hel" }]);
    controller.abort();
    await settle();
  });

  it("gives one failure for a refused token, whatever the SDK throws after its result", async () => {
    const { events, isOver } = run({ messages: readRecording("invalid-token") });
    await settle();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "failed" });
    expect(JSON.stringify(events)).toContain("SHEPOD_CLAUDE_OAUTH_TOKEN");
    expect(isOver()).toBe(true);
  });

  it("ignores what follows the result", async () => {
    const messages = [resultMessage(), textDelta("late"), resultMessage({ is_error: true })];
    const { events } = run({ messages });
    await settle();
    expect(events).toEqual([{ kind: "completed" }]);
  });

  it("aborts Claude 5 s after the result when it does not end by itself", async () => {
    const { claude, events, isOver } = run({ messages: [resultMessage()], staysAlive: true });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(events).toEqual([{ kind: "completed" }]);
    expect(isOver()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isOver()).toBe(true);
    expect(claude.calls[0]?.hasEnded).toBe(true);
    expect(events).toEqual([{ kind: "completed" }]);
  });

  it("says that Claude Code could not start when it fails before any message", async () => {
    const thrown = new Error(`exited with code 1. stderr: bad ${CLAUDE_TOKEN}`);
    const { claude, events, isOver } = run({ messages: [], thrown });
    await settle();
    expect(events).toEqual([
      {
        kind: "failed",
        message: "Claude Code could not start: exited with code 1. stderr: bad <token>",
      },
    ]);
    expect(isOver()).toBe(true);
    expect(claude.calls[0]?.isInputOpen).toBe(false);
  });

  it("fails with the SDK's words when it throws during the answer", async () => {
    const thrown = new Error(`terminated by signal SIGKILL ${CLAUDE_TOKEN}`);
    const { events } = run({ messages: [MESSAGE_START, textDelta("Hel")], thrown });
    await settle();
    expect(events).toEqual([
      { kind: "text_delta", text: "Hel" },
      { kind: "failed", message: "terminated by signal SIGKILL <token>" },
    ]);
  });

  it("fails when Claude ends without a result", async () => {
    const { claude, controller, events, isOver } = run({
      messages: [MESSAGE_START],
      endsEarly: true,
    });
    await settle();
    expect(events).toEqual([
      { kind: "failed", message: "Claude Code ended without finishing its answer." },
    ]);
    expect(isOver()).toBe(true);
    // A stop that comes too late does nothing.
    controller.abort();
    expect(claude.calls[0]?.interruptCount).toBe(0);
  });

  it("fails when the session cannot be read or the query cannot be created", async () => {
    const sdk = new FakeClaudeSdk({ messages: [] }).sdk;
    const drivers = [
      { ...sdk, getSessionInfo: () => Promise.reject(new Error("unreadable")) },
      {
        ...sdk,
        query: () => {
          throw new Error("no binary");
        },
      },
    ].map(
      (each) =>
        new ClaudeDriver({
          token: CLAUDE_TOKEN,
          otherTokens: [CORE_TOKEN],
          environment: {},
          sdk: each,
          onQuota: () => true,
        }),
    );
    const events: AgentEvent[] = [];
    for (const driver of drivers) {
      for await (const event of driver.runTurn(TURN, new AbortController().signal)) {
        events.push(event);
      }
    }
    expect(events).toEqual([
      { kind: "failed", message: "Claude Code could not start: unreadable" },
      { kind: "failed", message: "Claude Code could not start: no binary" },
    ]);
  });

  it("interrupts Claude when asked to stop, and gives stopped once", async () => {
    const { claude, controller, events, isOver } = run({
      messages: readRecording("stopped"),
      holdBefore: STOPPED_HOLD,
    });
    await settle();
    expect(claude.calls[0]?.interruptCount).toBe(0);
    controller.abort();
    await settle();
    expect(claude.calls[0]?.interruptCount).toBe(1);
    expect(claude.calls[0]?.options.abortController?.signal.aborted).toBe(false);
    expect(events.map((event) => event.kind)).toEqual([
      "model_used",
      "tool_started",
      "tool_finished",
      "stopped",
    ]);
    expect(JSON.stringify(events)).not.toContain("doesn't want to proceed");
    expect(isOver()).toBe(true);
  });

  it.each<ClaudeScript["interrupt"]>(["hangs", "rejects"])(
    "aborts Claude 5 s after an interrupt that %s, and gives stopped",
    async (interrupt) => {
      const { claude, controller, events, isOver } = run({
        messages: readRecording("stopped"),
        holdBefore: STOPPED_HOLD,
        interrupt,
      });
      await settle();
      controller.abort();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(claude.calls[0]?.options.abortController?.signal.aborted).toBe(false);
      expect(isOver()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(events.map((event) => event.kind)).toEqual(["model_used", "tool_started", "stopped"]);
      expect(isOver()).toBe(true);
    },
  );

  it("gives stopped, not failed, for any error once asked to stop", async () => {
    const messages = [
      MESSAGE_START,
      resultMessage({ is_error: true, api_error_status: 401, result: "x" }),
    ];
    const { controller, events } = run({ messages, holdBefore: 1 });
    await settle();
    controller.abort();
    await settle();
    expect(events).toEqual([{ kind: "stopped" }]);
  });

  it("stays completed when the answer ended just as the stop was asked", async () => {
    const { controller, events } = run({
      messages: [MESSAGE_START, resultMessage()],
      holdBefore: 1,
    });
    await settle();
    controller.abort();
    await settle();
    expect(events).toEqual([{ kind: "completed" }]);
  });

  it("does not interrupt a turn that has given its result", async () => {
    const { claude, controller, events } = run({ messages: [resultMessage()], staysAlive: true });
    await settle();
    controller.abort();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(claude.calls[0]?.interruptCount).toBe(0);
    expect(events).toEqual([{ kind: "completed" }]);
  });

  it("does not start Claude when the stop comes before it", async () => {
    const { claude, controller, events, isOver } = run({ messages: readRecording("text") });
    controller.abort();
    await settle();
    expect(claude.calls).toHaveLength(0);
    expect(events).toEqual([{ kind: "stopped" }]);
    expect(isOver()).toBe(true);
  });

  it("closes Claude and its input when nobody reads the turn any more", async () => {
    const claude = new FakeClaudeSdk({
      messages: [MESSAGE_START, textDelta("Hel")],
      staysAlive: true,
    });
    const driver = new ClaudeDriver({
      token: CLAUDE_TOKEN,
      otherTokens: [CORE_TOKEN],
      environment: {},
      sdk: claude.sdk,
      onQuota: () => true,
    });
    for await (const event of driver.runTurn(TURN, new AbortController().signal)) {
      expect(event).toEqual({ kind: "text_delta", text: "Hel" });
      break;
    }
    await settle();
    expect(claude.calls[0]).toMatchObject({ hasEnded: true, isInputOpen: false });
  });

  it("gives the quotas received before and after the final event, apart from the events", async () => {
    const quotaOf = (utilization: number): SDKMessage =>
      claudeMessage({
        type: "rate_limit_event",
        rate_limit_info: { unifiedWindows: { five_hour: { utilization } } },
      });
    const turn = run({ messages: [quotaOf(0.42), resultMessage(), quotaOf(0.43)] });
    await settle();
    const account = accountFingerprint("claude-code", CLAUDE_TOKEN);

    expect(turn.quotas).toEqual([
      { account, windows: [{ minutes: 300, usedPercent: 42 }] },
      { account, windows: [{ minutes: 300, usedPercent: 43 }] },
    ]);
    expect(turn.events).toEqual([{ kind: "completed" }]);
    expect(turn.isOver()).toBe(true);
  });

  it("ends the turn the same when a quota cannot be given nor read, and says each once", async () => {
    const lines = spyOnLogs();
    const good = claudeMessage({
      type: "rate_limit_event",
      rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.42 } } },
    });
    const bad = claudeMessage({ type: "rate_limit_event", rate_limit_info: "private" });
    const { events, isOver } = run(
      { messages: [good, good, bad, bad, resultMessage()] },
      { isQuotaRefused: true },
    );
    await settle();

    expect(events).toEqual([{ kind: "completed" }]);
    expect(isOver()).toBe(true);
    expect(lines()).toHaveLength(2);
    expect(lines().join()).not.toMatch(/private|[0-9a-f]{64}/);
  });
});
