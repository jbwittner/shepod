import { afterEach, describe, expect, it, vi } from "vitest";

import { StateLog } from "../../../src/drivers/state-log.ts";
import { spyOnLogs } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StateLog.recover", () => {
  it("says once that a reported state is over, and nothing when none was reported", () => {
    const lines = spyOnLogs();
    const states = new StateLog();
    states.recover("disk", "free");
    expect(lines()).toHaveLength(0);
    states.report("disk", "warn", "in use");
    states.recover("disk", "free");
    states.recover("disk", "free");
    expect(lines()).toHaveLength(2);
    expect(lines()[1]).toContain('"msg":"free"');
  });
});
