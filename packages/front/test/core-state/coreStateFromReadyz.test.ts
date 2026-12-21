import { describe, expect, it } from "vitest";

import { coreStateFromReadyz } from "../../src/lib/core-state.ts";

describe("coreStateFromReadyz", () => {
  it("shows the core ready when /readyz says so", () => {
    expect(coreStateFromReadyz({ status: "ready" })).toBe("ready");
  });

  it("shows the core shutting down when /readyz says so", () => {
    expect(coreStateFromReadyz({ status: "shutting_down" })).toBe("shutting down");
  });

  it("shows the database unavailable when /readyz says so", () => {
    expect(coreStateFromReadyz({ status: "database_unavailable" })).toBe("database unavailable");
  });

  it("shows the core unreachable when the answer breaks the contract", () => {
    expect(coreStateFromReadyz({ status: "ok" })).toBe("unreachable");
    expect(coreStateFromReadyz(undefined)).toBe("unreachable");
  });
});
