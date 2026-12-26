import { randomUUID } from "node:crypto";

import type { AnswerRequest, Question, QuestionReply } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  InvalidAnswerError,
  TurnRefusedError,
  UnknownConversationError,
} from "../../../src/conversations/conversations.service.ts";
import {
  questionOf,
  type ReportingListener,
  type ServiceUnderTest,
  serviceUnderTest,
  settle,
} from "../../helpers.ts";

/** Most events of one turn that wait to be written. */
const MAX_WAITING_EVENTS = 1000;

/** How long the agent may stay silent about a reply before the user can answer again. */
const DELIVERY_TIMEOUT_MS = 45_000;

/** How long an event is written again before its turn is given up. */
const WRITE_RETRY_PERIOD_MS = 30_000;

/** The user's choice for the only question of questionOf(). */
const RED: QuestionReply = { kind: "choices", choices: [[0]] };

/** A turn whose question is open, and the answer that fits it. */
type AskedTurn = { id: string; listener: ReportingListener; request: AnswerRequest };

/** An answer on its way, and how it ended: undefined while nobody knows. */
type SentAnswer = { result: "accepted" | Error | undefined };

let tested: ServiceUnderTest;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  tested = serviceUnderTest();
});

afterEach(() => {
  tested.service.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Starts a conversation whose turn asks these questions, both events being stored. */
async function startAsking(questions: Question[] = [questionOf()]): Promise<AskedTurn> {
  const { id } = await tested.service.create("demo", "One");
  await settle();
  const { listener, turn } = tested.gateway.turnAt(0);
  const questionId = randomUUID();
  listener.onEvent({ kind: "question_asked", questionId, questions });
  await settle();
  return { id, listener, request: { turnId: turn.turnId, questionId, reply: RED } };
}

/** Answers, and records the end of the request without waiting for it. */
async function send(id: string, request: AnswerRequest): Promise<SentAnswer> {
  const sent: SentAnswer = { result: undefined };
  tested.service.answer(id, request).then(
    () => {
      sent.result = "accepted";
    },
    (error: unknown) => {
      sent.result = error as Error;
    },
  );
  await settle();
  return sent;
}

/** Checks that this answer was refused because the agent no longer waits for it. */
function expectRefused(sent: SentAnswer): void {
  expect(sent.result).toBeInstanceOf(TurnRefusedError);
  expect(sent.result).toMatchObject({
    reason: {
      code: "question_closed",
      message: "The agent no longer waits for this answer.",
    },
  });
}

describe("ConversationsService.answer", () => {
  it("gives the reply to the agent, and resolves once it closed the question as answered", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    expect(tested.gateway.answers).toEqual([
      { agent: "demo", message: { type: "question_answer", ...request } },
    ]);
    expect(sent.result).toBeUndefined();
    const { questionId, reply } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered", reply });
    await settle();
    expect(sent.result).toBe("accepted");
  });

  it("accepts an ordinary message, whatever the questions", async () => {
    const { id, request } = await startAsking([questionOf(), questionOf({ options: [] })]);
    const reply: QuestionReply = { kind: "message", text: "Neither" };
    await send(id, { ...request, reply });
    expect(tested.gateway.answers).toMatchObject([{ message: { reply } }]);
  });

  it("accepts one list of choices for each question, with several where they are allowed", async () => {
    const { id, request } = await startAsking([questionOf(), questionOf({ isMultiple: true })]);
    const reply: QuestionReply = { kind: "choices", choices: [[0], [0, 1]] };
    await send(id, { ...request, reply });
    expect(tested.gateway.answers).toMatchObject([{ message: { reply } }]);
  });

  it("decides on the outcome alone, which the presence of a reply does not change", async () => {
    const { id, listener, request } = await startAsking();
    const { questionId, reply } = request;
    const accepted = await send(id, request);
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered" });
    await settle();
    expect(accepted.result).toBe("accepted");
    const nextId = randomUUID();
    listener.onEvent({ kind: "question_asked", questionId: nextId, questions: [questionOf()] });
    const refused = await send(id, { ...request, questionId: nextId });
    listener.onEvent({ kind: "question_closed", questionId: nextId, outcome: "cancelled", reply });
    await settle();
    expectRefused(refused);
  });

  it("refuses a reply that arrives as the wait ends", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    const { questionId } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "timed_out" });
    await settle();
    expectRefused(sent);
  });

  it("refuses a second answer while the first is on its way, and sends only one", async () => {
    const { id, listener, request } = await startAsking();
    const first = await send(id, request);
    const second = await send(id, { ...request, reply: { kind: "message", text: "Two" } });
    expectRefused(second);
    expect(first.result).toBeUndefined();
    expect(tested.gateway.answers).toHaveLength(1);
    const { questionId } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered" });
    await settle();
    expect(first.result).toBe("accepted");
  });

  it("refuses another question, another turn, or a question already closed", async () => {
    const { id, listener, request } = await startAsking();
    expectRefused(await send(id, { ...request, questionId: randomUUID() }));
    expectRefused(await send(id, { ...request, turnId: randomUUID() }));
    const { questionId } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "timed_out" });
    expectRefused(await send(id, request));
    expect(tested.gateway.answers).toEqual([]);
  });

  it("refuses an answer when no turn runs", async () => {
    const { id, listener, request } = await startAsking();
    listener.onEvent({ kind: "completed" });
    await settle();
    expectRefused(await send(id, request));
    expect(tested.gateway.answers).toEqual([]);
  });

  it("keeps the question open when the agent closes another one", async () => {
    const { id, listener, request } = await startAsking();
    listener.onEvent({ kind: "question_closed", questionId: randomUUID(), outcome: "timed_out" });
    await send(id, request);
    expect(tested.gateway.answers).toHaveLength(1);
  });

  it("refuses the reply on its way when the agent asks something else", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    const questionId = randomUUID();
    listener.onEvent({ kind: "question_asked", questionId, questions: [questionOf()] });
    await settle();
    expectRefused(sent);
  });

  it("refuses the reply on its way when the turn completes", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    listener.onEvent({ kind: "completed" });
    await settle();
    expectRefused(sent);
  });

  it("refuses the reply on its way when the connection is lost", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    listener.onLost();
    await settle();
    expectRefused(sent);
  });

  it("refuses the reply on its way when the store fails", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    tested.store.failure = "before";
    listener.onEvent({ kind: "context_lost" });
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_PERIOD_MS);
    expectRefused(sent);
  });

  it("refuses the reply on its way when the turn is past the bound of waiting events", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    for (let index = 0; index <= MAX_WAITING_EVENTS; index += 1) {
      listener.onEvent({ kind: "context_lost" });
    }
    await settle();
    expectRefused(sent);
  });

  it("refuses the reply on its way when the service closes", async () => {
    const { id, request } = await startAsking();
    const sent = await send(id, request);
    tested.service.close();
    await settle();
    expectRefused(sent);
    expect((await send(id, request)).result).toMatchObject({ reason: { code: "agent_offline" } });
    expect(tested.gateway.answers).toHaveLength(1);
  });

  it("accepts the reply only once the end of its question is stored", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    const append = tested.store.append.bind(tested.store);
    let release = (): void => {};
    vi.spyOn(tested.store, "append").mockImplementationOnce(async (...call) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return append(...call);
    });
    const { questionId, reply } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered", reply });
    // The turn may end before the write: the agent took the reply all the same.
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(sent.result).toBeUndefined();
    release();
    await settle();
    expect(sent.result).toBe("accepted");
  });

  it("accepts the reply although the next question came before its end was stored, and takes the next answer", async () => {
    const { id, listener, request } = await startAsking();
    const first = await send(id, request);
    const append = tested.store.append.bind(tested.store);
    let release = (): void => {};
    vi.spyOn(tested.store, "append").mockImplementationOnce(async (...call) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return append(...call);
    });
    const { questionId, reply } = request;
    const nextId = randomUUID();
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered", reply });
    listener.onEvent({ kind: "question_asked", questionId: nextId, questions: [questionOf()] });
    await settle();
    expect(first.result).toBeUndefined();
    release();
    await settle();
    expect(first.result).toBe("accepted");

    const second = await send(id, { ...request, questionId: nextId });
    expect(tested.gateway.answers).toHaveLength(2);
    listener.onEvent({ kind: "question_closed", questionId: nextId, outcome: "answered", reply });
    await settle();
    expect(second.result).toBe("accepted");
  });

  it("refuses a reply the agent took but the store lost, so that the user keeps the text", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    tested.store.failure = "before";
    const { questionId, reply } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered", reply });
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_PERIOD_MS);
    expectRefused(sent);
  });

  it("refuses choices that do not fit the questions, and sends nothing", async () => {
    const { id, request } = await startAsking([questionOf(), questionOf({ isMultiple: true })]);
    const unfit = [
      { reason: "a question without a list", choices: [[0]] },
      { reason: "a list too many", choices: [[0], [0], [0]] },
      { reason: "two choices where one is taken", choices: [[0, 1], [0]] },
      { reason: "a position past the options", choices: [[0], [2]] },
      { reason: "the same choice twice", choices: [[0], [1, 1]] },
    ];
    for (const { reason, choices } of unfit) {
      const sent = await send(id, { ...request, reply: { kind: "choices", choices } });
      expect(sent.result, reason).toBeInstanceOf(InvalidAnswerError);
    }
    expect(tested.gateway.answers).toEqual([]);
    const choices = [[0], [1]];
    await send(id, { ...request, reply: { kind: "choices", choices } });
    expect(tested.gateway.answers).toHaveLength(1);
  });

  it("refuses at once a reply on its way when the agent leaves, and keeps the question open", async () => {
    const { id, listener, request } = await startAsking();
    const sent = tested.service.answer(id, request);
    listener.onDetached();
    await expect(sent).rejects.toMatchObject({ reason: { code: "agent_offline" } });
    expect(await tested.service.find(id)).toMatchObject({ state: "waiting" });
  });

  it("refuses a reply while the agent is away, and lets the user answer again", async () => {
    const { id, listener, request } = await startAsking();
    tested.gateway.isTakingAnswers = false;
    expect((await send(id, request)).result).toMatchObject({
      reason: { code: "agent_offline", message: "The agent is offline." },
    });
    expect(await tested.service.find(id)).toMatchObject({ state: "waiting" });
    tested.gateway.isTakingAnswers = true;
    const again = await send(id, request);
    const { questionId } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered" });
    await settle();
    expect(again.result).toBe("accepted");
  });

  it("refuses the reply when the connection is lost while it is sent", async () => {
    const { id, listener, request } = await startAsking();
    tested.gateway.isTakingAnswers = false;
    tested.gateway.onAnswer = () => {
      listener.onLost();
    };
    expectRefused(await send(id, request));
  });

  it("refuses a reply about which the agent stays silent, then accepts a second one", async () => {
    const { id, listener, request } = await startAsking();
    const first = await send(id, request);
    await vi.advanceTimersByTimeAsync(DELIVERY_TIMEOUT_MS - 1);
    expect(first.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(first.result).toBeInstanceOf(TurnRefusedError);
    expect(first.result).toMatchObject({
      reason: {
        code: "question_closed",
        message: "The agent did not confirm this answer in time. You can send it again.",
      },
    });
    const second = await send(id, request);
    expect(tested.gateway.answers).toHaveLength(2);
    const { questionId, reply } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered", reply });
    await settle();
    expect(second.result).toBe("accepted");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not count the time of the write against the agent, which took the reply", async () => {
    const { id, listener, request } = await startAsking();
    const sent = await send(id, request);
    await vi.advanceTimersByTimeAsync(DELIVERY_TIMEOUT_MS - 1_000);
    tested.store.failure = "before";
    const { questionId, reply } = request;
    listener.onEvent({ kind: "question_closed", questionId, outcome: "answered", reply });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.result).toBeUndefined();
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.result).toBe("accepted");
  });

  it("leaves no timer behind when the reply is refused before the limit", async () => {
    const { id, listener, request } = await startAsking();
    await send(id, request);
    expect(vi.getTimerCount()).toBe(1);
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses an unknown conversation", async () => {
    const { request } = await startAsking();
    const sent = await send(randomUUID(), request);
    expect(sent.result).toBeInstanceOf(UnknownConversationError);
  });

  it("stores the text received before a question ahead of it", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    const questionId = randomUUID();
    listener.onEvent({ kind: "text_delta", text: "I wonder." });
    listener.onEvent({ kind: "question_asked", questionId, questions: [questionOf()] });
    await settle();
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "text", text: "I wonder." },
      { kind: "question_asked", questionId },
    ]);
  });
});
