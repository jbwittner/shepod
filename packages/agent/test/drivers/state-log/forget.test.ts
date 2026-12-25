import { afterEach, describe, expect, it, vi } from "vitest";

import { StateLog } from "../../../src/drivers/state-log.ts";
import { spyOnLogs } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StateLog.forget", () => {
  it("lets the same state be logged again, without a line of its own", () => {
    const lines = spyOnLogs();
    const states = new StateLog();
    states.report("account", "info", "confirmed");
    states.forget("account");
    expect(lines()).toHaveLength(1);
    states.report("account", "info", "confirmed");
    expect(lines()).toHaveLength(2);
  });
});
