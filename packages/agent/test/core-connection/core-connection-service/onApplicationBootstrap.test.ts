import { describe, expect, it, vi } from "vitest";

import { CoreConnectionService } from "../../../src/core-connection/core-connection.service.ts";

describe("CoreConnectionService.onApplicationBootstrap", () => {
  it("opens the connection to the core", () => {
    const connection = { start: vi.fn(), stop: vi.fn() };
    new CoreConnectionService({ connection }).onApplicationBootstrap();
    expect(connection.start).toHaveBeenCalledTimes(1);
  });
});
