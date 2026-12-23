import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { questionOf, type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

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

describe("ConversationsService.find", () => {
  it("finds a conversation, or undefined when it is unknown", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    expect(await tested.service.find(id)).toMatchObject({ id, state: "running" });
    expect(await tested.service.find(randomUUID())).toBeUndefined();
  });

  it("gives the state waiting while a question is open, then running, then idle", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    const questionId = randomUUID();
    listener.onEvent({ kind: "question_asked", questionId, questions: [questionOf()] });
    await settle();
    expect(await tested.service.find(id)).toMatchObject({ id, state: "waiting" });
    listener.onEvent({ kind: "question_closed", questionId, outcome: "timed_out" });
    await settle();
    expect(await tested.service.find(id)).toMatchObject({ state: "running" });
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(await tested.service.find(id)).toMatchObject({ state: "idle" });
  });

  it("no longer gives waiting when the turn ended without closing its question", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    listener.onEvent({
      kind: "question_asked",
      questionId: randomUUID(),
      questions: [questionOf()],
    });
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.given).toHaveLength(2);
    expect(await tested.service.find(id)).toMatchObject({ state: "running" });
  });
});
