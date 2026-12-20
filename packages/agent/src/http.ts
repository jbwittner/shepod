import { timingSafeEqual } from "node:crypto";
import type { AgentLive, AgentReady, AgentStatus } from "@shepod/agent-protocol";
import { Hono } from "hono";

export type HttpDeps = {
  /** The status given to the core. */
  status: () => AgentStatus;
  /** Names of what the agent misses to work; empty when ready. */
  missing: () => string[];
  /** The agent's core token, reread on each call. */
  readToken: () => string | undefined;
};

/** The agent's HTTP API (port 8082): read-only, GET only. */
export function createHttpApp(deps: HttpDeps): Hono {
  const app = new Hono();

  // Depends neither on the WebSocket nor on the core: a redeployed core must not restart the agents.
  app.get("/livez", (c) => c.json({ status: "ok" } satisfies AgentLive));

  app.get("/readyz", (c) => {
    const missing = deps.missing();
    return missing.length === 0
      ? c.json({ status: "ready", missing } satisfies AgentReady)
      : c.json({ status: "not_ready", missing } satisfies AgentReady, 503);
  });

  app.get("/status", (c) => {
    if (!isAuthorized(c.req.header("authorization"), deps.readToken())) {
      return c.body(null, 401);
    }
    return c.json(deps.status() satisfies AgentStatus);
  });

  return app;
}

function isAuthorized(header: string | undefined, token: string | undefined): boolean {
  if (!token || !header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length).trim());
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
