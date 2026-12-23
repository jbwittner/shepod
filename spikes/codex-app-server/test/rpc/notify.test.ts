import { describe, expect, it } from "vitest";

import { connectFakeServer } from "../helpers.ts";

describe("AppServerClient.notify", () => {
  it("writes the method alone, without an id", () => {
    const server = connectFakeServer();

    server.client.notify("initialized");

    expect(server.readWritten()).toEqual([{ method: "initialized" }]);
  });
});
