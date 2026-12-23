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

describe("ConversationsService.list", () => {
  it("lists the stored conversations", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    expect(await tested.service.list()).toMatchObject([{ id, state: "running" }]);
  });

  it("gives the state waiting to the only conversation whose question is open", async () => {
    const asking = await tested.service.create("demo", "One");
    const other = await tested.service.create("demo", "Two");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({
      kind: "question_asked",
      questionId: randomUUID(),
      questions: [questionOf()],
    });
    await settle();
    const conversations = await tested.service.list();
    const states = new Map(conversations.map(({ id, state }) => [id, state]));
    expect(states.get(asking.id)).toBe("waiting");
    expect(states.get(other.id)).toBe("running");
  });
});
