import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { whenAborted } from "../../../src/drivers/when-aborted.ts";
import { outcomeOf, settle } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("whenAborted", () => {
  it("resolves once the signal is aborted, not before", async () => {
    const controller = new AbortController();
    const outcome = outcomeOf(whenAborted(controller.signal));
    await settle();
    expect(outcome).toEqual({});
    controller.abort();
    await settle();
    expect(outcome).toHaveProperty("value");
  });

  it("resolves at once for a signal that is already aborted", async () => {
    const outcome = outcomeOf(whenAborted(AbortSignal.abort()));
    await settle();
    expect(outcome).toHaveProperty("value");
  });
});
