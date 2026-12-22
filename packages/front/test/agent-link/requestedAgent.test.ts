import { describe, expect, it } from "vitest";

import { requestedAgent } from "../../src/lib/agent-link.ts";

describe("requestedAgent", () => {
  it("is the agent named in the address", () => {
    expect(requestedAgent(new URL("http://localhost/?agent=web-shop"))).toBe("web-shop");
  });

  it("is undefined when the address names none", () => {
    expect(requestedAgent(new URL("http://localhost/"))).toBeUndefined();
    expect(requestedAgent(new URL("http://localhost/?agent="))).toBeUndefined();
  });
});
