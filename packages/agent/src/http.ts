import { timingSafeEqual } from "node:crypto";
import {
  type AgentLive,
  AgentPath,
  type AgentReady,
  type AgentStatus,
  AUTHORIZATION_HEADER,
  LiveStatus,
  ReadinessStatus,
  readBearerToken,
} from "@jbwittner/shepod-agent-protocol";
import { Hono } from "hono";
import { HttpStatus } from "./http-status.ts";

/** What the agent's HTTP API needs from the rest of the agent. */
export type HttpDeps = {
  /** The status given to the core. */
  status: () => AgentStatus;
  /** Names of what the agent misses to work; empty when ready. */
  missing: () => string[];
  /** The agent's core token, reread on each call. */
  readToken: () => string | undefined;
};

/** The agent's HTTP API on port 8082: read-only, GET only, tested with request(). */
export function createHttpApp(deps: HttpDeps): Hono {
  const app = new Hono();

  // Depends neither on the WebSocket nor on the core: a redeployed core must not restart agents.
  app.get(AgentPath.livez, (c) => c.json({ status: LiveStatus.ok } satisfies AgentLive));

  app.get(AgentPath.readyz, (c) => {
    let response: Response;
    const missing = deps.missing();
    if (missing.length === 0) {
      const body: AgentReady = { status: ReadinessStatus.ready, missing };
      response = c.json(body);
    } else {
      const body: AgentReady = { status: ReadinessStatus.notReady, missing };
      response = c.json(body, HttpStatus.serviceUnavailable);
    }
    return response;
  });

  app.get(AgentPath.status, (c) => {
    let response: Response;
    const token = readBearerToken(c.req.header(AUTHORIZATION_HEADER));
    if (isCoreToken(token, deps.readToken())) {
      response = c.json(deps.status() satisfies AgentStatus);
    } else {
      // No detail on why: a caller without the token learns nothing about the agent.
      response = c.body(null, HttpStatus.unauthorized);
    }
    return response;
  });

  return app;
}

/** True when the given token is the agent's core token, compared in constant time. */
function isCoreToken(given: string | undefined, expected: string | undefined): boolean {
  let isSame = false;
  if (given !== undefined && expected !== undefined) {
    const givenBytes = Buffer.from(given);
    const expectedBytes = Buffer.from(expected);
    if (givenBytes.length === expectedBytes.length) {
      isSame = timingSafeEqual(givenBytes, expectedBytes);
    }
  }
  return isSame;
}
