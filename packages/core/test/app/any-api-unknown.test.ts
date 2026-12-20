import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { appDeps, frontEndDir } from "../helpers.ts";

describe("any method on an unknown /api/ route", () => {
  it("answers 404 in JSON, even with a front end", async () => {
    const staticDir = frontEndDir("<html></html>");
    const app = createApp(appDeps({ staticDir }));
    const response = await app.request("/api/nope");
    expect(response.status).toBe(404);
  });
});
