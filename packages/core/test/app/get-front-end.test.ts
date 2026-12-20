import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { appDeps, frontEndDir } from "../helpers.ts";

describe("GET on a front-end route", () => {
  it("serves index.html for a client-side route", async () => {
    const staticDir = frontEndDir("<html>shepod</html>");
    const app = createApp(appDeps({ staticDir }));
    const response = await app.request("/agents/demo");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>shepod</html>");
  });
});
