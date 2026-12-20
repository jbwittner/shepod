import { AgentReadySchema, AgentStatusSchema, PROTOCOL_VERSION } from "@shepod/agent-protocol";
import { describe, expect, it } from "vitest";
import { createHttpApp, type HttpDeps } from "./http.ts";

const status = {
  agent: "demo",
  agentVersion: "0.0.0",
  protocolVersion: PROTOCOL_VERSION,
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  startedAt: "2026-12-20T10:00:00.000Z",
  connection: { state: "connected" as const, since: "2026-12-20T10:00:01.000Z" },
};

function app(overrides: Partial<HttpDeps> = {}) {
  return createHttpApp({
    status: () => status,
    missing: () => [],
    readToken: () => "token-demo",
    ...overrides,
  });
}

describe("agent HTTP API", () => {
  it("is live without a token", async () => {
    expect((await app({ readToken: () => undefined }).request("/livez")).status).toBe(200);
  });

  it("is ready when nothing is missing", async () => {
    const res = await app().request("/readyz");
    expect(res.status).toBe(200);
    expect(AgentReadySchema.parse(await res.json())).toEqual({ status: "ready", missing: [] });
  });

  it("names what is missing with 503", async () => {
    const res = await app({ missing: () => ["secret core_token"] }).request("/readyz");
    expect(res.status).toBe(503);
    expect(AgentReadySchema.parse(await res.json())).toEqual({
      status: "not_ready",
      missing: ["secret core_token"],
    });
  });

  it("gives its status with the core token", async () => {
    const res = await app().request("/status", { headers: { authorization: "Bearer token-demo" } });
    expect(res.status).toBe(200);
    expect(AgentStatusSchema.parse(await res.json())).toEqual(status);
  });

  it("refuses the status without the right token, without details", async () => {
    for (const authorization of ["", "Bearer wrong", "token-demo"]) {
      const res = await app().request("/status", { headers: { authorization } });
      expect(res.status).toBe(401);
      expect(await res.text()).toBe("");
    }
  });

  it("refuses the status when the agent has no token", async () => {
    const res = await app({ readToken: () => undefined }).request("/status", {
      headers: { authorization: "Bearer " },
    });
    expect(res.status).toBe(401);
  });
});
