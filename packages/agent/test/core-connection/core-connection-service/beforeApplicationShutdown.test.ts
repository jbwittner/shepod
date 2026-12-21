import { describe, expect, it, vi } from "vitest";

import { CoreConnectionService } from "../../../src/core-connection/core-connection.service.ts";

describe("CoreConnectionService.beforeApplicationShutdown", () => {
  it("closes the connection to the core", () => {
    const connection = { start: vi.fn(), stop: vi.fn() };
    new CoreConnectionService({ connection }).beforeApplicationShutdown();
    expect(connection.stop).toHaveBeenCalledTimes(1);
  });
});
