import type { HttpAdapterHost } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableFilter } from "../../../src/api/store-unavailable.filter.ts";
import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StoreUnavailableFilter.catch", () => {
  it("answers 503 and logs the code only", () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const reply = vi.fn();
    const filter = new StoreUnavailableFilter({
      httpAdapter: { reply },
    } as unknown as HttpAdapterHost);
    const response = {};
    const error = new StoreUnavailableError("ECONNREFUSED", false);
    filter.catch(error, new ExecutionContextHost([{}, response]));
    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: 503, message: "Service Unavailable" },
      503,
    );
    expect(String(output.mock.calls[0])).toContain('"code":"ECONNREFUSED"');
    // The quotas use this filter too.
    expect(String(output.mock.calls[0])).toContain('"msg":"store unavailable"');
  });
});
