import type { ExecutionContext } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { CoreTokenGuard } from "../../../src/api/core-token.guard.ts";

/** A Nest execution context of an HTTP request carrying this Authorization header. */
function requestWith(authorization: string | undefined): ExecutionContext {
  const request = { headers: { authorization } };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** Whether the guard lets this request through, false when it refuses it. */
function isAllowed(guard: CoreTokenGuard, authorization: string | undefined): boolean {
  let isAllowedRequest: boolean;
  try {
    isAllowedRequest = guard.canActivate(requestWith(authorization));
  } catch {
    isAllowedRequest = false;
  }
  return isAllowedRequest;
}

describe("CoreTokenGuard.canActivate", () => {
  it("lets the agent's core token through", () => {
    const guard = new CoreTokenGuard({ readToken: () => "token-demo" });
    expect(isAllowed(guard, "Bearer token-demo")).toBe(true);
  });

  it("refuses another token, a missing header and a token without Bearer", () => {
    const guard = new CoreTokenGuard({ readToken: () => "token-demo" });
    expect(isAllowed(guard, "Bearer token-other")).toBe(false);
    expect(isAllowed(guard, undefined)).toBe(false);
    expect(isAllowed(guard, "token-demo")).toBe(false);
  });

  it("refuses everything when the agent has no token", () => {
    const guard = new CoreTokenGuard({ readToken: () => undefined });
    expect(isAllowed(guard, "Bearer ")).toBe(false);
  });
});
