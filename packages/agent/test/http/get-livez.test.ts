import { describe, expect, it } from "vitest";
import { demoHttpApp } from "../helpers.ts";

describe("GET /livez", () => {
  it("is live without a token", async () => {
    const response = await demoHttpApp({ readToken: () => undefined }).request("/livez");
    expect(response.status).toBe(200);
  });
});
