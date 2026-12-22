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

describe("ConversationsService.list", () => {
  it("lists the stored conversations", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    expect(await tested.service.list()).toMatchObject([{ id, state: "running" }]);
  });
});
