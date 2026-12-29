import { describe, expect, it } from "vitest";

import { isCheckEnded, UNCHECKED_DELETION } from "../../src/lib/conversation-deletion.ts";
import { NO_LOSS } from "../helpers.ts";

describe("isCheckEnded", () => {
  it("is true once there is an answer, or a reason for having none", () => {
    expect(isCheckEnded({ ...UNCHECKED_DELETION, loss: NO_LOSS })).toBe(true);
    expect(isCheckEnded({ ...UNCHECKED_DELETION, problem: "offline" })).toBe(true);
  });

  it("is false before the check, and during it", () => {
    expect(isCheckEnded(UNCHECKED_DELETION)).toBe(false);
    expect(isCheckEnded({ ...UNCHECKED_DELETION, isChecking: true })).toBe(false);
  });
});
