import { describe, expect, it } from "vitest";

import { connectCodexClient, flushStreams } from "../../helpers.ts";

describe("CodexClient.notify", () => {
  it("sends the method alone, without an id", async () => {
    const { client, received } = connectCodexClient();
    client.notify("initialized");
    await flushStreams();
    expect(received()).toEqual([{ method: "initialized" }]);
  });

  it("does nothing once the input is closed", async () => {
    const { client, input, received } = connectCodexClient();
    input.end();
    client.notify("initialized");
    await flushStreams();
    expect(received()).toEqual([]);
  });
});
