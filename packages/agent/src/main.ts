#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { serve } from "@hono/node-server";
import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { readConfig } from "./config.ts";
import { CoreConnection } from "./connection.ts";
import { helloMessage } from "./hello.ts";
import { createHttpApp } from "./http.ts";
import { log } from "./log.ts";
import { CORE_TOKEN_FILE, readSecret } from "./secrets.ts";

/** The agent's package.json, one folder above both src/ and dist/: it holds the version. */
const PACKAGE_FILE = new URL("../package.json", import.meta.url);

/** Longest wait for a graceful shutdown before the process is forced to exit. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long. */
const EXIT_CODE_FORCED = 1;

const config = readConfig(process.env);
const { version } = JSON.parse(readFileSync(PACKAGE_FILE, "utf8")) as { version: string };
const instanceId = randomUUID();
const startedAt = new Date().toISOString();

/** The agent's core token, reread on each call so that a rotated token needs no restart. */
function readCoreToken(): string | undefined {
  return readSecret(config.secretsDir, CORE_TOKEN_FILE);
}

/**
 * Lists by name what this agent misses to work, for /readyz and /status; empty when ready.
 * Checked on each call, so that a secret mounted after startup is picked up.
 */
function listMissingRequirements(): string[] {
  const missing: string[] = [];

  // Without its token, the agent can neither connect to the core nor check calls to /status.
  if (readCoreToken() === undefined) {
    missing.push(`secret ${CORE_TOKEN_FILE}`);
  }

  // The home folder is the agent's disk: worktrees and SDK sessions are written there.
  const home = homedir();
  try {
    accessSync(home, constants.W_OK);
  } catch {
    missing.push(`writable home ${home}`);
  }

  return missing;
}

const connection = new CoreConnection({
  url: config.coreUrl,
  hello: helloMessage(config.agent, version, instanceId),
  readToken: readCoreToken,
});

const app = createHttpApp({
  readToken: readCoreToken,
  missing: listMissingRequirements,
  status: () => ({
    agent: config.agent,
    agentVersion: version,
    protocolVersion: PROTOCOL_VERSION,
    instanceId,
    startedAt,
    connection: connection.state,
  }),
});

const http = serve({ fetch: app.fetch, port: config.httpPort }, (info) => {
  const { agent, coreUrl } = config;
  log("info", "agent started", { agent, port: info.port, version, instanceId, core: coreUrl });
});
connection.start();

/** Closes the connection to the core and the HTTP API, then exits. */
function shutdown(signal: string): void {
  log("info", "shutting down", { signal });
  setTimeout(() => {
    process.exit(EXIT_CODE_FORCED);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  connection.stop();
  http.close(() => {
    process.exit(EXIT_CODE_CLEAN);
  });
}

// Graceful shutdown: Kubernetes, Docker and systemd send SIGTERM before killing the process.
process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  shutdown("SIGINT");
});
