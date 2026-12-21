import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UnknownConversationError } from "../../../src/conversations/conversations.service.ts";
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

describe("ConversationsService.stop", () => {
  it("asks the agent to stop the running turn, and starts the waiting one once it did", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    await tested.service.stop(id);
    const { turn, listener } = tested.gateway.turnAt(0);
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId: turn.turnId }]);
    listener.onEvent({ kind: "stopped" });
    await settle();
    expect(tested.gateway.given).toHaveLength(2);
    expect(tested.gateway.stops).toHaveLength(1);
  });

  it("does nothing when no turn runs", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    await tested.service.stop(id);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("does not reach the next turn when it arrives after the final event", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    // The final event is received but not stored yet: the next turn starts while stop() runs.
    await tested.service.stop(id);
    await settle();
    expect(tested.gateway.given).toHaveLength(2);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("refuses an unknown conversation", async () => {
    await expect(tested.service.stop(randomUUID())).rejects.toThrow(UnknownConversationError);
  });

  it("stops the turn even while the database is down", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.store.failure = "before";
    await tested.service.stop(id);
    expect(tested.gateway.stops).toHaveLength(1);
  });
});
