import { randomUUID } from "node:crypto";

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

describe("ConversationsService.find", () => {
  it("finds a conversation, or undefined when it is unknown", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    expect(await tested.service.find(id)).toMatchObject({ id, state: "running" });
    expect(await tested.service.find(randomUUID())).toBeUndefined();
  });
});
