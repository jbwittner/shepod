import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentListSchema, LiveSchema, ReadySchema } from "@shepod/front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

const registry = { list: () => [{ name: "demo", state: "offline" as const }] };

describe("GET /livez", () => {
  it("responds according to the front-end contract", async () => {
    const res = await createApp({ registry, isShuttingDown: () => false }).request("/livez");
    expect(res.status).toBe(200);
    expect(LiveSchema.parse(await res.json())).toEqual({ status: "ok" });
  });
});

describe("GET /readyz", () => {
  it("is ready while running", async () => {
    const res = await createApp({ registry, isShuttingDown: () => false }).request("/readyz");
    expect(res.status).toBe(200);
    expect(ReadySchema.parse(await res.json())).toEqual({ status: "ready" });
  });

  it("answers 503 once shutdown starts", async () => {
    const res = await createApp({ registry, isShuttingDown: () => true }).request("/readyz");
    expect(res.status).toBe(503);
    expect(ReadySchema.parse(await res.json())).toEqual({ status: "shutting_down" });
  });
});

describe("GET /api/agents", () => {
  it("lists the agents according to the front-end contract", async () => {
    const res = await createApp({ registry, isShuttingDown: () => false }).request("/api/agents");
    expect(AgentListSchema.parse(await res.json())).toEqual({
      agents: [{ name: "demo", state: "offline" }],
    });
  });

  it("answers 404 in JSON for an unknown API route, even with a front end", async () => {
    const staticDir = mkdtempSync(join(tmpdir(), "shepod-front-"));
    writeFileSync(join(staticDir, "index.html"), "<html></html>");
    const res = await createApp({ registry, isShuttingDown: () => false, staticDir }).request(
      "/api/nope",
    );
    expect(res.status).toBe(404);
  });
});

describe("static front end", () => {
  it("serves index.html for a client-side route", async () => {
    const staticDir = mkdtempSync(join(tmpdir(), "shepod-front-"));
    writeFileSync(join(staticDir, "index.html"), "<html>shepod</html>");
    const res = await createApp({ registry, isShuttingDown: () => false, staticDir }).request(
      "/agents/demo",
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>shepod</html>");
  });
});
