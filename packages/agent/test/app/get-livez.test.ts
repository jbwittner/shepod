import { afterEach, describe, expect, it } from "vitest";

import { type RunningAgent, startAgent } from "../helpers.ts";

let agent: RunningAgent | undefined;

afterEach(async () => {
  await agent?.close();
});

describe("GET /livez", () => {
  it("is live without a token", async () => {
    agent = await startAgent({ readToken: () => undefined });
    const response = await fetch(`${agent.url}/livez`);
    expect(response.status).toBe(200);
  });

  it("sends no X-Powered-By header", async () => {
    agent = await startAgent();
    const response = await fetch(`${agent.url}/livez`);
    expect(response.headers.get("x-powered-by")).toBeNull();
  });

  it("sends no ETag header, which a probe has no use for", async () => {
    agent = await startAgent();
    const response = await fetch(`${agent.url}/livez`);
    expect(response.headers.get("etag")).toBeNull();
  });
});
