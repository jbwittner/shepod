import { describe, expect, it } from "vitest";

import { findStopReason } from "../../failure.ts";

describe("findStopReason", () => {
  it.each([
    ["unauthorized", "login"],
    ["usageLimitExceeded", "usage limit"],
    ["rateLimitExceeded", "usage limit"],
    ["sessionBudgetExceeded", "usage limit"],
    ["organizationSpendLimitExceeded", "usage limit"],
    [{ httpConnectionFailed: { httpStatusCode: null } }, "network"],
    [{ responseStreamConnectionFailed: { httpStatusCode: 503 } }, "server"],
    [{ responseStreamDisconnected: { httpStatusCode: null } }, "network"],
    [{ responseTooManyFailedAttempts: { httpStatusCode: 500 } }, "server"],
    ["serverOverloaded", "server"],
    ["internalServerError", "server"],
    [{ responseStreamConnectionFailed: { httpStatusCode: 401 } }, "login"],
    [{ responseTooManyFailedAttempts: { httpStatusCode: 403 } }, "blocked"],
    [{ responseStreamDisconnected: { httpStatusCode: 404 } }, "HTTP error"],
    [{ responseTooManyFailedAttempts: { httpStatusCode: 429 } }, "usage limit"],
  ])("tells that %j would make the next turns fail too", (codexErrorInfo, reason) => {
    expect(findStopReason(codexErrorInfo)).toBe(reason);
  });

  it.each([
    "badRequest",
    "contextWindowExceeded",
    "other",
    { activeTurnNotSteerable: { turnKind: "review" } },
    null,
    undefined,
  ])("gives nothing for %j, which concerns one turn", (codexErrorInfo) => {
    expect(findStopReason(codexErrorInfo)).toBeUndefined();
  });
});
