import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CodexEvents,
  type CodexOutput,
  type FollowedTurn,
} from "../../../src/drivers/codex-events.ts";
import {
  CODEX_TURN,
  codexDelta,
  codexEnd,
  codexError,
  codexNaming,
  codexParams,
  codexQuestion,
  type CodexRecordingName,
  codexTurnOf,
  followedEvents,
  leaksOf,
  madeUpLogin,
  readCodexRecording,
  spyOnLogs,
} from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** What one turn of a recording gives, all the notifications of the recording being read. */
function replay(name: CodexRecordingName, turn: FollowedTurn): CodexOutput[] {
  const events = new CodexEvents(() => []);
  const given = events.begin(turn);
  for (const { direction, message } of readCodexRecording(name)) {
    if (direction === "received" && message.method !== undefined) {
      given.push(...events.receive(message.method, message.params));
    }
  }
  return given;
}

/** The turns of a recording, in the order in which they started. */
function turnsOf(name: CodexRecordingName): FollowedTurn[] {
  return readCodexRecording(name)
    .filter(({ message }) => message.method === "turn/started")
    .map(({ message }) => {
      const params = message.params as { threadId: string; turn: { id: string } };
      return { threadId: params.threadId, turnId: params.turn.id, model: "gpt-6.3-astra" };
    });
}

/** The only turn of a recording. */
function turnOf(name: CodexRecordingName): FollowedTurn {
  const [turn] = turnsOf(name);
  if (turn === undefined) {
    throw new Error("the recording has no turn");
  }
  return turn;
}

/** The whole text of these events. */
function textOf(events: CodexOutput[]): string {
  return events.map((event) => (event.kind === "text_delta" ? event.text : "")).join("");
}

/** These events without their texts. */
function withoutText(events: CodexOutput[]): CodexOutput[] {
  return events.filter((event) => event.kind !== "text_delta");
}

/** An item that starts, or that is completed, with these fields. */
function item(fields: Record<string, unknown>): Record<string, unknown> {
  return codexParams({ item: { id: "item-1", ...fields } });
}

/** The name and the summary of a tool, from its item. */
const tools: [string, Record<string, unknown>, string, string][] = [
  ["a command", { type: "commandExecution", command: "ls \n -l" }, "command", "ls -l"],
  [
    "a patch",
    { type: "fileChange", changes: [{ path: "a.txt" }, { path: "b.txt" }] },
    "patch",
    "a.txt, b.txt",
  ],
  ["a search", { type: "webSearch", query: "weather" }, "web_search", "weather"],
  [
    "a tool of an MCP server",
    { type: "mcpToolCall", server: "github", tool: "search", arguments: { q: "a" } },
    "github.search",
    '{"q":"a"}',
  ],
  [
    "another tool",
    { type: "dynamicToolCall", tool: "show_file", arguments: { path: "a" } },
    "show_file",
    '{"path":"a"}',
  ],
];

/** What an item says when it is completed, and whether this is an error. */
const ends: [Record<string, unknown>, boolean][] = [
  [{ type: "commandExecution", status: "completed", exitCode: 0 }, false],
  [{ type: "commandExecution", status: "completed", exitCode: 2 }, true],
  [{ type: "commandExecution", status: "failed", exitCode: null }, true],
  [{ type: "commandExecution", status: "declined", exitCode: null }, true],
  [{ type: "fileChange", status: "completed" }, false],
  [{ type: "fileChange", status: "failed" }, true],
  [{ type: "mcpToolCall", status: "failed" }, true],
  [{ type: "dynamicToolCall", status: "completed", success: true }, false],
  [{ type: "dynamicToolCall", status: "completed", success: false }, true],
  [{ type: "webSearch" }, false],
];

describe("CodexEvents.receive", () => {
  describe("on the recordings", () => {
    it("gives the text, the tool and the end of a whole turn", () => {
      const given = replay("turns-full-turn", turnOf("turns-full-turn"));
      expect(textOf(given)).toBe(
        "I’ll create `hello.txt` and verify its contents.\n\n" +
          "I created `hello.txt` and verified that it contains only the word `hello`.",
      );
      const toolUseId = "exec-922cc096-a36b-4c18-89be-906572d736bb";
      const command = "/bin/bash -lc 'printf hello > hello.txt && printf hello | cmp - hello.txt'";
      expect(withoutText(given)).toEqual([
        { kind: "model_used", model: "gpt-6.3-astra" },
        {
          kind: "tool_started",
          toolUseId,
          name: "command",
          summary: command,
          details: { command: { start: command, omitted: 0, end: "" } },
        },
        {
          kind: "tool_finished",
          toolUseId,
          isError: false,
          details: { output: { start: "", omitted: 0, end: "" }, exitCode: 0 },
        },
        { kind: "completed" },
      ]);
    });

    it("never mixes two conversations", () => {
      const [first, second, ...others] = turnsOf("turns-parallel-threads").map((turn) =>
        replay("turns-parallel-threads", turn),
      );
      expect(others).toEqual([]);
      expect(textOf(first ?? [])).toContain("a.txt");
      expect(textOf(first ?? [])).not.toContain("b.txt");
      expect(textOf(second ?? [])).toContain("b.txt");
      expect(textOf(second ?? [])).not.toContain("a.txt");
      for (const given of [first, second]) {
        expect(given?.at(-1)).toEqual({ kind: "completed" });
        expect(given?.filter((event) => event.kind === "completed")).toHaveLength(1);
      }
    });

    it("closes as failed the command that an interruption cut, then says stopped", () => {
      const given = replay("turns-interruption", turnOf("turns-interruption"));
      const toolUseId = "exec-245eb027-4624-4329-b559-4efa9ae5e243";
      expect(withoutText(given).slice(-2)).toEqual([
        { kind: "tool_finished", toolUseId, isError: true },
        { kind: "stopped" },
      ]);
    });

    it("says what to do when ChatGPT refuses the login, once", () => {
      const given = replay("renewal-expired-session", turnOf("renewal-expired-session"));
      expect(given).toEqual([
        { kind: "model_used", model: "gpt-6.3-astra" },
        {
          kind: "failed",
          message:
            'ChatGPT refused the login of this agent: run "codex login --device-auth" in it.',
        },
      ]);
    });
  });

  describe("on the tools", () => {
    it.each(tools)("names %s, and says what it was asked", (_kind, fields, name, summary) => {
      expect(followedEvents().receive("item/started", item(fields))).toMatchObject([
        { kind: "tool_started", toolUseId: "item-1", name, summary },
      ]);
    });

    it.each(ends)("reads from %j whether it failed", (fields, isError) => {
      const events = followedEvents();
      events.receive("item/started", item({ type: fields["type"], command: "", tool: "a" }));
      expect(events.receive("item/completed", item(fields))).toMatchObject([
        { kind: "tool_finished", toolUseId: "item-1", isError },
      ]);
    });

    it("gives the whole command, then its output and its exit code, without any token", () => {
      const token = "secret-token-made-up-0123456789";
      const events = followedEvents([token]);
      const command = { type: "commandExecution", command: `cd /tmp\necho ${token}` };
      const completed = {
        ...command,
        status: "failed",
        aggregatedOutput: `\u001B[31mred ${token}\n`,
        exitCode: 3,
      };
      expect(events.receive("item/started", item(command))).toMatchObject([
        { details: { command: { start: "cd /tmp\necho <token>", omitted: 0, end: "" } } },
      ]);
      expect(events.receive("item/completed", item(completed))).toEqual([
        {
          kind: "tool_finished",
          toolUseId: "item-1",
          isError: true,
          details: { output: { start: "red <token>\n", omitted: 0, end: "" }, exitCode: 3 },
        },
      ]);
    });

    it.each([
      [{ status: "completed", aggregatedOutput: null, exitCode: 0 }, "nothing was printed", ""],
      [
        { status: "declined", aggregatedOutput: null, exitCode: null },
        "it is not known",
        undefined,
      ],
      [{ status: "completed", aggregatedOutput: 3, exitCode: null }, "it is not known", undefined],
    ])("reads from %j that %s", (fields, _meaning, start) => {
      const events = followedEvents();
      events.receive("item/started", item({ type: "commandExecution", command: "ls" }));
      const [finished] = events.receive(
        "item/completed",
        item({ type: "commandExecution", ...fields }),
      );
      expect(finished?.kind === "tool_finished" && finished.details?.output?.start).toBe(start);
    });

    it("gives no details for another tool", () => {
      const events = followedEvents();
      const search = { type: "webSearch", query: "shepod", aggregatedOutput: "a", exitCode: 0 };
      const given = [
        ...events.receive("item/started", item(search)),
        ...events.receive("item/completed", item(search)),
      ];
      expect(given).toHaveLength(2);
      for (const event of given) {
        expect(event).not.toHaveProperty("details");
      }
    });

    it("closes a tool once, and none that was not started", () => {
      const events = followedEvents();
      const completed = item({ type: "commandExecution", status: "completed" });
      expect(events.receive("item/completed", completed)).toEqual([]);
      events.receive("item/started", item({ type: "commandExecution", command: "ls" }));
      expect(events.receive("item/completed", completed)).toHaveLength(1);
      expect(events.receive("item/completed", completed)).toEqual([]);
      expect(events.receive("turn/completed", codexEnd("completed"))).toEqual([
        { kind: "completed" },
      ]);
    });
  });

  describe("on the text", () => {
    it("separates two messages by an empty line, also when a tool came between them", () => {
      const events = followedEvents();
      const command = { type: "commandExecution", id: "tool" };
      const given = [
        ...events.receive("item/agentMessage/delta", codexDelta("one", "First")),
        ...events.receive("item/agentMessage/delta", codexDelta("one", " message.")),
        ...events.receive("item/started", item(command)),
        ...events.receive("item/completed", item(command)),
        ...events.receive("item/agentMessage/delta", codexDelta("two", "Second.")),
        ...events.receive("item/agentMessage/delta", codexDelta("three", "Third.")),
      ];
      expect(textOf(given)).toBe("First message.\n\nSecond.\n\nThird.");
    });

    it("adds no empty line for a message without text", () => {
      const events = followedEvents();
      const given = [
        ...events.receive("item/agentMessage/delta", codexDelta("one", "")),
        ...events.receive("item/agentMessage/delta", codexDelta("two", "Text")),
        ...events.receive("item/completed", item({ type: "agentMessage", id: "three", text: "" })),
      ];
      expect(textOf(given)).toBe("Text");
    });

    it("gives what a whole message holds and that was not streamed", () => {
      const events = followedEvents();
      const given = [
        ...events.receive("item/agentMessage/delta", codexDelta("one", "Half")),
        ...events.receive(
          "item/completed",
          item({ type: "agentMessage", id: "one", text: "Half and half" }),
        ),
        ...events.receive(
          "item/completed",
          item({ type: "agentMessage", id: "two", text: "Red or blue?", questions: [] }),
        ),
      ];
      expect(textOf(given)).toBe("Half and half\n\nRed or blue?");
    });

    it("never waits for the next message to give the last letters of one", () => {
      const events = followedEvents(["secret-token-made-up-0123456789"]);
      const delta = codexDelta("one", "It is a sec");
      const completed = item({ type: "agentMessage", id: "one", text: "It is a sec" });
      expect(textOf(events.receive("item/agentMessage/delta", delta))).toBe("It is a ");
      expect(textOf(events.receive("item/completed", completed))).toBe("sec");
    });
  });

  describe("on the questions", () => {
    const delta = "item/agentMessage/delta";
    const completed = "item/completed";

    it("gives a question with what Codex wrote, its card, and its text for want of a card", () => {
      expect(followedEvents().receive(completed, codexQuestion("ask", "Which one?"))).toEqual([
        {
          kind: "codex_question",
          item: {
            text: "Which one?\n- red\n- blue",
            questions: [{ title: "Which one?", options: ["red", "blue"] }],
          },
          questions: [
            {
              question: "Which one?",
              header: "",
              isMultiple: false,
              options: [
                { label: "red", description: "" },
                { label: "blue", description: "" },
              ],
            },
          ],
          isWhole: true,
          text: [{ kind: "text_delta", text: "Which one?\n- red\n- blue" }],
        },
      ]);
    });

    it("keeps an empty line around a question, whether it is shown as a card or as a text", () => {
      const events = followedEvents();
      const given = [
        ...events.receive(delta, codexDelta("one", "Before.")),
        ...events.receive(completed, codexQuestion("ask", "Which one?", null)),
        ...events.receive(delta, codexDelta("two", "After.")),
      ];
      expect(given).toMatchObject([
        { text: "Before." },
        { kind: "codex_question", text: [{ text: "\n\nWhich one?" }] },
        { text: "\n\nAfter." },
      ]);
    });

    it("gives before the question the last letters of the text that it follows", () => {
      const events = followedEvents(["secret-token-made-up-0123456789"]);
      const given = [
        ...events.receive(delta, codexDelta("one", "It is a sec")),
        ...events.receive(completed, codexQuestion("ask", "Which one?", null)),
      ];
      expect(given).toMatchObject([
        { text: "It is a " },
        { text: "sec" },
        { kind: "codex_question", text: [{ text: "\n\nWhich one?" }] },
      ]);
    });

    it("masks a token in the title, the choices and the text, but not in what Codex wrote", () => {
      const { refreshToken } = madeUpLogin("events", 1);
      const params = codexQuestion("ask", `Use ${refreshToken}?`, [`Yes, ${refreshToken}`, "No"]);
      const [question] = followedEvents([refreshToken]).receive(completed, params);
      if (question?.kind !== "codex_question") {
        throw new Error("no question");
      }
      expect(leaksOf(JSON.stringify([question.questions, question.text]), [refreshToken])).toEqual(
        [],
      );
      expect(question.questions[0]?.question).toBe("Use <token>?");
      expect(question.item.questions[0]?.options).toEqual([`Yes, ${refreshToken}`, "No"]);
    });

    it("masks a token that the cut of a long text would leave in pieces", () => {
      const { refreshToken } = madeUpLogin("events", 1);
      const title = `${"a".repeat(1_990)}${refreshToken}${"b".repeat(100)}`;
      const params = codexQuestion("ask", title, ["x".repeat(201)]);
      const [question] = followedEvents([refreshToken]).receive(completed, params);
      if (question?.kind !== "codex_question") {
        throw new Error("no question");
      }
      expect(question.questions[0]?.question).toBe(`${"a".repeat(1_990)}<token>bbb`);
    });

    it("gives the text of a message whose questions cannot be read", () => {
      const params = item({ type: "agentMessage", id: "ask", text: "Which?", questions: [{}] });
      expect(followedEvents().receive(completed, params)).toEqual([
        { kind: "text_delta", text: "Which?" },
      ]);
    });
  });

  describe("on the tokens", () => {
    const { accessToken } = madeUpLogin("events", 1);

    it("masks a token that comes in small pieces, even when a tool starts between them", () => {
      const { refreshToken } = madeUpLogin("events", 1);
      const events = followedEvents([refreshToken]);
      const given = events.receive("item/agentMessage/delta", codexDelta("one", "It is "));
      const command = item({ type: "commandExecution", command: "ls" });
      for (let start = 0; start < refreshToken.length; start += 5) {
        const piece = codexDelta("one", refreshToken.slice(start, start + 5));
        given.push(...events.receive("item/agentMessage/delta", piece));
        if (start === 5) {
          given.push(...events.receive("item/started", command));
        }
      }
      given.push(...events.receive("item/agentMessage/delta", codexDelta("one", " there")));
      expect(leaksOf(textOf(given), [refreshToken])).toEqual([]);
      expect(textOf(given)).toBe(`It is ${refreshToken.slice(0, 10)}<token> there`);
    });

    it("masks a token in the summary of a tool and in an error", () => {
      const events = followedEvents([accessToken]);
      const command = { type: "commandExecution", command: `echo ${accessToken}` };
      expect(events.receive("item/started", item(command))).toMatchObject([
        { summary: "echo <token>" },
      ]);
      const error = { message: `refused: ${accessToken}`, codexErrorInfo: "other" };
      expect(events.receive("turn/completed", codexEnd("failed", error)).at(-1)).toEqual({
        kind: "failed",
        message: "refused: <token>",
      });
    });
  });

  describe("on the rest", () => {
    it("gives the words of Codex for a failure, those of its last error when the end has none", () => {
      const error = { message: "usage limit", codexErrorInfo: "usageLimitExceeded" };
      expect(followedEvents().receive("turn/completed", codexEnd("failed", error))).toEqual([
        { kind: "failed", message: "usage limit" },
      ]);
      const events = followedEvents();
      expect(events.receive("error", codexError(false))).toEqual([]);
      expect(events.receive("turn/completed", codexEnd("failed"))).toEqual([
        { kind: "failed", message: "reconnecting" },
      ]);
    });

    it("reads an end whose status is not known as a failure", () => {
      expect(followedEvents().receive("turn/completed", codexEnd("lost"))).toEqual([
        { kind: "failed", message: "" },
      ]);
    });

    it("names the model again only when Codex changes it", () => {
      const events = followedEvents();
      const rerouted = codexParams({ fromModel: CODEX_TURN.model, toModel: "gpt-5.5" });
      expect(events.receive("model/rerouted", rerouted)).toEqual([
        { kind: "model_used", model: "gpt-5.5" },
      ]);
      expect(events.receive("model/rerouted", rerouted)).toEqual([]);
    });

    it("ignores the other threads, and the other turns of this thread", () => {
      const events = followedEvents();
      const delta = codexDelta("one", "Not mine");
      expect(events.receive("item/agentMessage/delta", { ...delta, threadId: "other" })).toEqual(
        [],
      );
      expect(events.receive("item/agentMessage/delta", { ...delta, turnId: "other" })).toEqual([]);
      const end = { threadId: CODEX_TURN.threadId, turn: { id: "other", status: "completed" } };
      expect(events.receive("turn/completed", end)).toEqual([]);
    });

    it("ignores what it does not know or cannot read, and logs none of it", () => {
      const lines = spyOnLogs();
      const events = followedEvents();
      expect(
        events.receive("turn/moderationMetadata", codexParams({ metadata: "secret" })),
      ).toEqual([]);
      expect(events.receive("turn/new", codexParams({ text: "secret" }))).toEqual([]);
      expect(events.receive("item/started", item({ type: "sleep", durationMs: 1 }))).toEqual([]);
      expect(events.receive("item/completed", item({ type: "new", status: "failed" }))).toEqual([]);
      expect(events.receive("item/started", codexParams({ item: "secret" }))).toEqual([]);
      expect(events.receive("item/agentMessage/delta", undefined)).toEqual([]);
      expect(events.receive("turn/completed", codexEnd("completed"))).toEqual([
        { kind: "completed" },
      ]);
      expect(lines()).toEqual([]);
    });

    it("gives nothing after the end", () => {
      const events = followedEvents();
      events.receive("turn/completed", codexEnd("completed"));
      expect(events.receive("item/agentMessage/delta", codexDelta("one", "Late"))).toEqual([]);
      expect(events.receive("turn/completed", codexEnd("completed"))).toEqual([]);
    });
  });

  it("shows each turn of a direct sub-agent as a tool, open while it works", () => {
    const events = followedEvents();
    const { threadId } = CODEX_TURN;
    /** What the events give for the start or the end of a turn of this thread. */
    const turn = (method: string, thread: string, status?: string): unknown[] =>
      events.receive(`turn/${method}`, codexTurnOf(thread, `turn-${thread}`, status));
    /** The end of the tool of the sub-agent "child". */
    const finished = (isError: boolean): AgentEvent => ({
      kind: "tool_finished",
      toolUseId: "turn-child",
      isError,
    });

    expect(events.receive("item/started", codexNaming(threadId, "child", "/root/review"))).toEqual(
      [],
    );
    const started = { kind: "tool_started", toolUseId: "turn-child" };
    const line = { ...started, name: "sub_agent", summary: "review" };
    expect(turn("started", "child")).toEqual([line]);
    expect(turn("started", "stranger")).toEqual([]);
    expect(turn("completed", "child", "completed")).toEqual([finished(false)]);
    expect(turn("started", "child")).toEqual([line]);
    expect(turn("completed", "child", "failed")).toEqual([finished(true)]);
  });

  describe("with a sub-agent that works", () => {
    /** The fields by which a step says which sub-agent makes it. */
    const step = { parentToolUseId: "turn-c" };

    /** The events of a turn whose sub-agent "child" has just started its turn "turn-c". */
    function eventsWithSubagent(tokens: string[] = []): CodexEvents {
      const events = followedEvents(tokens);
      events.receive("item/started", codexNaming(CODEX_TURN.threadId, "child", "/root/review"));
      events.receive("turn/started", codexTurnOf("child", "turn-c"));
      return events;
    }

    /** The parameters of an item of the sub-agent. */
    function childItem(fields: Record<string, unknown>): Record<string, unknown> {
      return { threadId: "child", turnId: "turn-c", item: { id: "one", ...fields } };
    }

    it("gives its messages whole, and its tools, as the steps of its tool", () => {
      const { refreshToken: token } = madeUpLogin("sub", 1);
      const events = eventsWithSubagent([token]);
      const message = { type: "agentMessage", id: "m", text: `See ${token}` };
      const command = { type: "commandExecution", command: "ls" };
      const delta = { threadId: "child", turnId: "turn-c", itemId: "m", delta: "See" };
      expect(events.receive("item/agentMessage/delta", delta)).toEqual([]);
      expect(events.receive("item/completed", childItem(message))).toEqual([
        { kind: "subagent_text", ...step, text: "See <token>", isTask: false },
      ]);
      expect(events.receive("item/started", childItem(command))).toEqual([
        {
          kind: "tool_started",
          toolUseId: "one",
          name: "command",
          summary: "ls",
          ...step,
          details: { command: { start: "ls", omitted: 0, end: "" } },
        },
      ]);
      const ended = { ...command, exitCode: 1, aggregatedOutput: "a" };
      expect(events.receive("item/completed", childItem(ended))).toEqual([
        {
          kind: "tool_finished",
          toolUseId: "one",
          isError: true,
          ...step,
          details: { output: { start: "a", omitted: 0, end: "" }, exitCode: 1 },
        },
      ]);
    });

    it("never mixes its tools with those of the agent that have the same id", () => {
      const events = eventsWithSubagent();
      const command = { type: "commandExecution", id: "one", command: "ls" };
      events.receive("item/started", item(command));
      expect(events.receive("item/started", childItem(command))).toMatchObject([step]);
      const [ended] = events.receive("item/completed", item(command));
      expect(ended).not.toHaveProperty("parentToolUseId");
      expect(events.receive("item/completed", childItem(command))).toMatchObject([step]);
    });

    it("leaves the text of the agent as it is, even cut in the middle of a token", () => {
      const { refreshToken: token } = madeUpLogin("sub", 1);
      const events = eventsWithSubagent([token]);
      const given = events.receive("item/agentMessage/delta", codexDelta("a", token.slice(0, 9)));
      events.receive("item/completed", childItem({ type: "agentMessage", text: "Hi" }));
      events.receive("item/started", childItem({ type: "commandExecution", command: "ls" }));
      given.push(...events.receive("item/agentMessage/delta", codexDelta("a", token.slice(9))));
      expect(textOf(given)).toBe("<token>");
    });

    it("shows its own sub-agent as one step, whose steps are not given", () => {
      const events = eventsWithSubagent();
      events.receive("item/started", codexNaming("child", "inner", "/root/review/look"));
      expect(events.receive("turn/started", codexTurnOf("inner", "turn-i"))).toEqual([
        { kind: "tool_started", toolUseId: "turn-i", name: "sub_agent", summary: "look", ...step },
      ]);
      const inner = { type: "agentMessage", id: "m", text: "hidden" };
      expect(
        events.receive("item/completed", { threadId: "inner", turnId: "turn-i", item: inner }),
      ).toEqual([]);
      expect(events.receive("turn/completed", codexTurnOf("inner", "turn-i", "completed"))).toEqual(
        [{ kind: "tool_finished", toolUseId: "turn-i", isError: false, ...step }],
      );
    });

    it("gives nothing more of it once it has ended, nor of the tools it left open", () => {
      const events = eventsWithSubagent();
      const command = { type: "commandExecution", command: "ls" };
      events.receive("item/started", childItem(command));
      expect(events.receive("turn/completed", codexTurnOf("child", "turn-c", "completed"))).toEqual(
        [{ kind: "tool_finished", toolUseId: "turn-c", isError: false }],
      );
      expect(events.receive("item/completed", childItem(command))).toEqual([]);
      expect(events.end({ kind: "completed" })).toEqual([{ kind: "completed" }]);
    });

    it("closes only its own line when the turn ends before it", () => {
      const events = eventsWithSubagent();
      events.receive("item/started", childItem({ type: "commandExecution", command: "ls" }));
      expect(events.end({ kind: "stopped" })).toEqual([
        { kind: "tool_finished", toolUseId: "turn-c", isError: true },
        { kind: "stopped" },
      ]);
    });
  });
});
