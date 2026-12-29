import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type AgentEvent, SUBAGENT_STEPS_MAX, type TurnAttachment } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type { TurnReport } from "../../../src/turns/turn-outbox.ts";
import {
  askQuestion,
  configurationMessage,
  createRunner,
  DEFAULT_MODEL,
  FIRST,
  lastQuestionId,
  OTHER,
  QUESTION,
  receivedImage,
  SECOND,
  SETTINGS,
  settle,
  THIRD,
  turnStart,
} from "../../helpers.ts";

/** An error that throws again when its message is read. */
class UnreadableError extends Error {
  /** Throws, as a faulty library could. */
  override get message(): string {
    throw new Error("unreadable");
  }
}

let output: MockInstance<typeof console.log>;

/** Everything logged since the test started. */
function logged(): string {
  return output.mock.calls.map((call) => String(call[0])).join("\n");
}

beforeEach(() => {
  vi.useFakeTimers();
  output = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An image of a message, as the core describes it. */
const IMAGE: TurnAttachment = {
  id: "a1b2c3d4-0000-4000-8000-000000000001",
  name: "one.png",
  mediaType: "image/png",
  size: 5,
  digest: "a".repeat(64),
};

/** What the user reads when a driver throws, whatever it throws. */
const DRIVER_ERROR_MESSAGE = "The agent failed on an unexpected error: its logs name it.";

describe("TurnRunner.start", () => {
  it("starts the driver in the conversation's folder, which exists", async () => {
    const { runner, driver, home } = createRunner();
    runner.start(turnStart({ hasHistory: true }));
    await settle();
    expect(driver.runs).toHaveLength(1);
    expect(driver.runs[0]?.turn).toEqual({
      conversationId: FIRST.conversationId,
      text: "Hello",
      model: DEFAULT_MODEL,
      hasHistory: true,
      folder: join(home, "sessions", FIRST.conversationId),
      ask: expect.any(Function) as unknown,
    });
    expect(driver.runs[0]?.hadFolder).toBe(true);
  });

  it("gives the driver the model of the turn, or the agent's default one", async () => {
    const { runner, driver } = createRunner();
    runner.start(turnStart({ model: "claude-opus-5-5" }));
    runner.start(OTHER);
    await settle();
    expect(driver.runs.map((run) => run.turn.model)).toEqual(["claude-opus-5-5", DEFAULT_MODEL]);
  });

  it("receives the files of the message first, and gives them to the driver", async () => {
    const received = [receivedImage()];
    const receive = vi.fn(() => Promise.resolve(received));
    const { runner, driver } = createRunner({ attachments: { receive } });
    runner.start(turnStart({ attachments: [IMAGE] }));
    await settle();
    expect(receive).toHaveBeenCalledWith(FIRST.conversationId, [IMAGE], expect.any(AbortSignal));
    expect(driver.runs[0]?.turn.attachments).toEqual(received);
  });

  it("fails the turn with the reason when a file cannot be had, without starting the driver", async () => {
    const message = "The file one.png could not be received: the core no longer has it.";
    const receive = (): Promise<never> => Promise.reject(new Error(message));
    const { runner, driver, eventsOf } = createRunner({ attachments: { receive } });
    runner.start(turnStart({ attachments: [IMAGE] }));
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "failed", message }]);
    expect(driver.runs).toHaveLength(0);
  });

  it("fails a turn without any model, without starting the driver", async () => {
    const { runner, driver, eventsOf } = createRunner({ model: undefined });
    runner.start(FIRST);
    await settle();
    expect(eventsOf(FIRST)).toEqual([
      { kind: "failed", message: "No model was chosen, and the agent has no default one." },
    ]);
    expect(driver.runs).toHaveLength(0);
  });

  it("runs a turn that names its model on an agent without a default one", async () => {
    const { runner, driver } = createRunner({ model: undefined });
    runner.start(turnStart({ model: "claude-opus-5-5" }));
    await settle();
    expect(driver.runs[0]?.turn.model).toBe("claude-opus-5-5");
  });

  it("gives the driver the installed profile, which stays on the disk after the turn", async () => {
    const { runner, driver, home, profiles } = createRunner();
    const configuration = { ...configurationMessage({ java: "skill" }), soul: "Be kind." };
    profiles.install(configuration);
    const skill = join(home, ".shepod/profile/skills/java/SKILL.md");
    writeFileSync(skill, "changed by an earlier turn");

    runner.start(turnStart({ configurationId: configuration.id }));
    await settle();

    expect(driver.runs[0]?.turn.profile).toEqual({
      settings: {
        effort: "high",
      },
      soul: "Be kind.",
      subagents: [],
      folder: join(home, ".shepod/profile"),
    });
    expect(readFileSync(skill, "utf8")).toBe("skill");
    driver.runs[0]?.end();
    await settle();
    expect(readFileSync(skill, "utf8")).toBe("skill");
  });

  it("keeps the rules of the configuration a turn names, when another comes while it waits", async () => {
    const { runner, driver, profiles } = createRunner();
    const restricted = {
      ...configurationMessage({ java: "old" }),
      settings: { ...SETTINGS, maxTurns: 3 },
      soul: "Be careful.",
    };
    profiles.install(restricted);
    runner.start(FIRST);
    runner.start({ ...SECOND, configurationId: restricted.id });
    await settle();
    profiles.install({ ...configurationMessage({ java: "new" }), soul: "Be bold." });
    driver.runs[0]?.end();
    await settle();

    expect(driver.runs[1]?.turn.profile).toMatchObject({
      settings: { maxTurns: 3 },
      soul: "Be careful.",
    });
  });

  it("gives a turn that waited the newest skills, with the rules of the configuration it names", async () => {
    const { runner, driver, home, profiles } = createRunner();
    const named = { ...configurationMessage({ java: "old", former: "old" }), soul: "Be careful." };
    profiles.install(named);
    runner.start(FIRST);
    runner.start({ ...SECOND, configurationId: named.id });
    await settle();
    profiles.install({ ...configurationMessage({ java: "new" }), soul: "Be bold." });
    driver.runs[0]?.end();
    await settle();

    const skills = join(home, ".shepod/profile/skills");
    expect(driver.runs[1]?.turn.profile).toMatchObject({ soul: "Be careful." });
    expect(readFileSync(join(skills, "java/SKILL.md"), "utf8")).toBe("new");
    expect(existsSync(join(skills, "former"))).toBe(false);
  });

  it("gives no profile to a turn that names none, even if one is installed", async () => {
    const { runner, driver, profiles } = createRunner();
    profiles.install(configurationMessage({ java: "skill" }));
    runner.start(FIRST);
    await settle();
    expect(driver.runs[0]?.turn).not.toHaveProperty("profile");
  });

  it("sends the events in order, the driver's final one last", async () => {
    const { runner, driver, sent } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "text_delta", text: "Hel" });
    driver.runs[0]?.give({ kind: "text_delta", text: "lo" });
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    await settle();
    const { turnId } = FIRST;
    expect(sent).toEqual([
      { type: "turn_event", turnId, event: { kind: "text_delta", text: "Hel" } },
      { type: "turn_event", turnId, event: { kind: "text_delta", text: "lo" } },
      { type: "turn_event", turnId, event: { kind: "completed" } },
    ]);
  });

  it("sends each event as soon as the driver gives it", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "text_delta", text: "Hel" });
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "text_delta", text: "Hel" }]);
  });

  it("ignores what the driver gives after its final event, a second one or an error included", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.give({ kind: "text_delta", text: "late" });
    driver.runs[0]?.give({ kind: "failed", message: "late" });
    driver.runs[0]?.fail(new Error("late"));
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "completed" }]);
  });

  it("fails the turn when the driver ends without a final event", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "text_delta", text: "Hel" });
    driver.runs[0]?.end();
    await settle();
    expect(eventsOf(FIRST)).toEqual([
      { kind: "text_delta", text: "Hel" },
      { kind: "failed", message: "The agent ended the turn without finishing its answer." },
    ]);
  });

  it("neither shows nor logs the words of a driver's error, which may hold a token", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(turnStart({ text: "secret question" }));
    await settle();
    driver.runs[0]?.give({ kind: "text_delta", text: "secret answer" });
    driver.runs[0]?.fail(new TypeError("secret reason"));
    await settle();
    expect(eventsOf(FIRST).at(-1)).toEqual({
      kind: "failed",
      message: DRIVER_ERROR_MESSAGE,
    });
    expect(logged()).toContain("TypeError");
    expect(logged()).toContain(FIRST.turnId);
    expect(logged()).not.toContain("secret");
  });

  it.each<[string, unknown]>([
    ["an error without a message", new Error("")],
    ["an error whose message is an object", Object.assign(new Error("x"), { message: { a: 1 } })],
    ["an error whose name cannot be logged", Object.assign(new Error(""), { name: 1n })],
    ["an error whose message cannot be read", new UnreadableError()],
    ["nothing", undefined],
    ["a text", "a text"],
    ["an object without a prototype", Object.create(null)],
  ])(
    "fails the turn and goes on with the next one when the driver throws %s",
    async (_, thrown) => {
      const { runner, driver, eventsOf } = createRunner();
      runner.start(FIRST);
      runner.start(SECOND);
      await settle();
      driver.runs[0]?.fail(thrown);
      await settle();
      expect(eventsOf(FIRST)).toEqual([
        {
          kind: "failed",
          message: DRIVER_ERROR_MESSAGE,
        },
      ]);
      expect(driver.runs).toHaveLength(2);
      driver.runs[1]?.give({ kind: "completed" });
      driver.runs[1]?.end();
      await expect(runner.stopAll()).resolves.toBeUndefined();
    },
  );

  it("goes on with the next turn even when an event cannot be sent", async () => {
    const send = vi.fn<(event: TurnReport) => void>().mockImplementation(() => {
      throw new Error("not sent");
    });
    const { runner, driver } = createRunner({ send });
    runner.start(FIRST);
    runner.start(SECOND);
    await settle();
    driver.runs[0]?.end();
    await settle();
    expect(driver.runs).toHaveLength(2);
  });

  it("fails the turn at a malformed event and stops its driver, even one that hangs", async () => {
    const signals: AbortSignal[] = [];
    const { runner, eventsOf } = createRunner({
      driver: {
        async *runTurn(_turn, signal): AsyncGenerator<AgentEvent> {
          signals.push(signal);
          try {
            yield { kind: "text_delta" } as AgentEvent;
          } finally {
            await new Promise<void>(() => {});
          }
        },
        close: () => Promise.resolve(),
      },
    });
    runner.start(FIRST);
    runner.start(SECOND);
    await settle();
    expect(eventsOf(FIRST)).toEqual([
      { kind: "failed", message: "The agent gave an event that cannot be read." },
    ]);
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signals).toHaveLength(2);
  });

  it("still ends the turn when the driver's final event is malformed", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "failed" } as AgentEvent);
    await settle();
    expect(eventsOf(FIRST)).toMatchObject([{ kind: "failed" }]);
  });

  it("fails the turn when the driver throws before giving anything to follow", async () => {
    const { runner, eventsOf } = createRunner({
      driver: {
        runTurn: () => {
          throw new Error("no binary");
        },
        close: () => Promise.resolve(),
      },
    });
    runner.start(FIRST);
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "failed", message: DRIVER_ERROR_MESSAGE }]);
  });

  it("fails the turn when the folder cannot be created", async () => {
    const { runner, driver, home, eventsOf } = createRunner();
    writeFileSync(join(home, "sessions"), "a file, not a folder");
    runner.start(FIRST);
    await settle();
    expect(eventsOf(FIRST)).toMatchObject([{ kind: "failed" }]);
    expect(driver.runs).toHaveLength(0);
  });

  it("leaves out the steps of a sub-agent past the most that are kept", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    const step = {
      kind: "subagent_text",
      parentToolUseId: "a",
      text: "Hi",
      isTask: false,
    } as const;
    for (let index = 0; index <= SUBAGENT_STEPS_MAX; index += 1) {
      driver.runs[0]?.give(step);
    }
    driver.runs[0]?.give({ kind: "tool_finished", toolUseId: "a", isError: false });
    await settle();
    expect(eventsOf(FIRST)).toHaveLength(SUBAGENT_STEPS_MAX + 1);
    expect(eventsOf(FIRST).at(-1)).toMatchObject({ omittedSteps: 1 });
  });

  it("makes the events fit the contract: a long text is sent in several parts", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "text_delta", text: `${"a".repeat(15_999)}😀` });
    await settle();
    expect(eventsOf(FIRST)).toEqual([
      { kind: "text_delta", text: "a".repeat(15_999) },
      { kind: "text_delta", text: "😀" },
    ]);
  });

  it("fails the turn naming what is missing, without starting the driver", async () => {
    const { runner, driver, eventsOf } = createRunner({
      missing: () => ["variable SHEPOD_A", "variable SHEPOD_B"],
    });
    runner.start(FIRST);
    await settle();
    expect(eventsOf(FIRST)).toEqual([
      {
        kind: "failed",
        message: "The agent is not ready, to correct: variable SHEPOD_A, variable SHEPOD_B.",
      },
    ]);
    expect(driver.runs).toHaveLength(0);
  });

  it("ignores a turn that already runs or waits", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    runner.start(FIRST);
    runner.start(SECOND);
    runner.start(SECOND);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    await settle();
    driver.runs[1]?.give({ kind: "completed" });
    driver.runs[1]?.end();
    await settle();
    expect(driver.runs).toHaveLength(2);
    expect(eventsOf(FIRST)).toEqual([{ kind: "completed" }]);
    expect(eventsOf(SECOND)).toEqual([{ kind: "completed" }]);
  });

  it("waits for the end of the previous driver of the conversation, not only its final event", async () => {
    const { runner, driver } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    await settle();
    runner.start(SECOND);
    await settle();
    expect(driver.runs).toHaveLength(1);
    driver.runs[0]?.end();
    await settle();
    expect(driver.runs.map((run) => run.turn.text)).toEqual(["Hello", "Next"]);
  });

  it("makes a turn wait for the one that waited before it", async () => {
    const { runner, driver } = createRunner();
    runner.start(FIRST);
    runner.start(SECOND);
    await settle();
    driver.runs[0]?.end();
    await settle();
    runner.start(THIRD);
    await settle();
    expect(driver.runs.map((run) => run.turn.text)).toEqual(["Hello", "Next"]);
    driver.runs[1]?.end();
    await settle();
    expect(driver.runs.map((run) => run.turn.text)).toEqual(["Hello", "Next", "Last"]);
  });

  it("runs the turns of different conversations in parallel", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    runner.start(OTHER);
    await settle();
    expect(driver.runs).toHaveLength(2);
    driver.runs[1]?.give({ kind: "completed" });
    await settle();
    expect(eventsOf(OTHER)).toEqual([{ kind: "completed" }]);
    expect(eventsOf(FIRST)).toEqual([]);
  });

  it("stops a driver that does not end 10 s after its final event, then lets the next turn go", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    await settle();
    runner.start(SECOND);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(driver.runs[0]?.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(driver.runs[0]?.signal.aborted).toBe(true);
    expect(driver.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(driver.runs).toHaveLength(2);
    expect(eventsOf(FIRST)).toEqual([{ kind: "completed" }]);
  });

  it("leaves no timer once the driver has ended", async () => {
    const { runner, driver } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends the question a driver asks for its turn, while the driver waits", async () => {
    const { runner, driver, sent } = createRunner({ questionTimeout: 60 });
    runner.start(FIRST);
    runner.start(OTHER);
    await settle();
    void askQuestion(driver.runs[1]);
    expect(sent).toEqual([
      {
        type: "turn_event",
        turnId: OTHER.turnId,
        event: {
          kind: "question_asked",
          questionId: expect.any(String) as string,
          questions: [QUESTION],
          timeoutSeconds: 60,
        },
      },
    ]);
  });

  it("does not let the driver ask with a time of 0", async () => {
    const { runner, driver } = createRunner({ questionTimeout: 0 });
    runner.start(FIRST);
    await settle();
    expect(driver.runs).toHaveLength(1);
    expect(driver.runs[0]?.turn).not.toHaveProperty("ask");
  });

  it("closes the open question before the final event of the driver", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    const result = askQuestion(driver.runs[0]);
    const questionId = lastQuestionId(eventsOf(FIRST));
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    await expect(result).resolves.toEqual({ outcome: "cancelled" });
    await settle();
    expect(eventsOf(FIRST).slice(1)).toEqual([
      { kind: "question_closed", questionId, outcome: "cancelled" },
      { kind: "completed" },
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes the open question before the failure of a driver that throws", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    void askQuestion(driver.runs[0]);
    driver.runs[0]?.fail(new Error("broken"));
    await settle();
    expect(eventsOf(FIRST).slice(1)).toMatchObject([
      { kind: "question_closed", outcome: "cancelled" },
      { kind: "failed", message: DRIVER_ERROR_MESSAGE },
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a question asked after the final event, and sends nothing", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    await settle();
    await expect(askQuestion(driver.runs[0])).resolves.toEqual({ outcome: "cancelled" });
    expect(eventsOf(FIRST)).toEqual([{ kind: "completed" }]);
  });

  it("refuses to the driver a question that the contract refuses, and lets the turn go on", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    const run = driver.runs[0];
    await expect(run?.turn.ask?.([], run.signal)).rejects.toThrow();
    run?.give({ kind: "completed" });
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "completed" }]);
  });
});
