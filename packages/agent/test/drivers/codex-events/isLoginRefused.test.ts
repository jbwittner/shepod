import { describe, expect, it } from "vitest";

import { codexEnd, followedEvents } from "../../helpers.ts";

describe("CodexEvents.isLoginRefused", () => {
  it("is true only once the turn failed since the login was refused", () => {
    const events = followedEvents();
    expect(events.isLoginRefused).toBe(false);
    const error = { message: "log in again", codexErrorInfo: "unauthorized" };
    events.receive("turn/completed", codexEnd("failed", error));
    expect(events.isLoginRefused).toBe(true);
  });

  it("is false for another failure, whose reason may be an object", () => {
    const events = followedEvents();
    const codexErrorInfo = { httpConnectionFailed: { httpStatusCode: 500 } };
    events.receive("turn/completed", codexEnd("failed", { message: "no", codexErrorInfo }));
    expect(events.isLoginRefused).toBe(false);
  });
});
