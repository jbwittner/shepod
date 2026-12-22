import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { serviceUnderTest, settle } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ConversationsService.onModuleDestroy", () => {
  it("closes the service: a connection lost afterwards records no failure", async () => {
    const { service, store, gateway } = serviceUnderTest();
    const { id } = await service.create("demo", "Hi");
    await settle();
    service.onModuleDestroy();
    gateway.turnAt(0).listener.onLost();
    await settle();
    expect(store.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_started",
    ]);
  });
});
