import { PROTOCOL_VERSION } from "@shepod/agent-protocol";
import type { Hono } from "hono";
import { createHttpApp, type HttpDeps } from "../src/http.ts";

/** The status a test agent "demo" gives, connected to the core. */
export const DEMO_STATUS = {
  agent: "demo",
  agentVersion: "0.0.0",
  protocolVersion: PROTOCOL_VERSION,
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  startedAt: "2026-12-20T10:00:00.000Z",
  connection: { state: "connected" as const, since: "2026-12-20T10:00:01.000Z" },
};

/** The HTTP API of a ready agent "demo" whose token is "token-demo", with the given parts replaced. */
export function demoHttpApp(overrides: Partial<HttpDeps> = {}): Hono {
  return createHttpApp({
    status: () => DEMO_STATUS,
    missing: () => [],
    readToken: () => "token-demo",
    ...overrides,
  });
}
