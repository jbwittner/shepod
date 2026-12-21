import { describe, expect, it } from "vitest";

import { ShutdownState } from "../../../src/api/shutdown-state.ts";

describe("ShutdownState.beforeApplicationShutdown", () => {
  it("marks the core as shutting down", () => {
    const state = new ShutdownState();
    expect(state.isShuttingDown).toBe(false);
    state.beforeApplicationShutdown();
    expect(state.isShuttingDown).toBe(true);
  });
});
