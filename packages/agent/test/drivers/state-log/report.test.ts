import { afterEach, describe, expect, it, vi } from "vitest";

import { StateLog } from "../../../src/drivers/state-log.ts";
import { spyOnLogs } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StateLog.report", () => {
  it("logs a state once, until it changes, subject by subject", () => {
    const lines = spyOnLogs();
    const states = new StateLog();
    states.report("disk", "warn", "in use", { reason: "a" });
    states.report("account", "info", "confirmed");
    states.report("disk", "warn", "in use", { reason: "a" });
    expect(lines()).toHaveLength(2);
    expect(JSON.parse(lines()[0] ?? "")).toMatchObject({
      level: "warn",
      msg: "in use",
      reason: "a",
    });
    states.report("disk", "warn", "in use", { reason: "b" });
    expect(lines()).toHaveLength(3);
  });
});
