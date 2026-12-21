import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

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

describe("ConversationsService.close", () => {
  it("leaves no timer behind, whatever happens afterwards", async () => {
    const writing = await tested.service.create("demo", "One");
    await tested.service.create("demo", "Two");
    await settle();
    const first = tested.gateway.turnAt(0).listener;
    const second = tested.gateway.turnAt(1).listener;
    first.onEvent({ kind: "text_delta", text: "Half" });
    tested.store.failure = "before";
    second.onEvent({ kind: "context_lost" });
    await settle();
    expect(vi.getTimerCount()).toBe(2);
    tested.service.close();
    expect(vi.getTimerCount()).toBe(0);
    first.onEvent({ kind: "text_delta", text: " more" });
    first.onLost();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    expect(tested.store.storedEvents(writing.id)).toHaveLength(2);
  });

  it("gives no turn that was still being started", async () => {
    const startNextTurn = tested.store.startNextTurn.bind(tested.store);
    let release = (): void => {};
    vi.spyOn(tested.store, "startNextTurn").mockImplementationOnce(async (id) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return startNextTurn(id);
    });
    await tested.service.create("demo", "One");
    await settle();
    tested.service.close();
    release();
    await settle();
    expect(tested.gateway.given).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
