#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AgentModule, prepareApp } from "./agent.module.ts";
import { JsonLogger } from "./common/json-logger.ts";
import { log } from "./common/log.ts";
import { readConfig } from "./config/config.ts";
import { listMissingRequirements } from "./config/requirements.ts";
import { CORE_TOKEN_FILE, readSecret } from "./config/secrets.ts";
import { CoreConnection } from "./core-connection/connection.ts";
import { helloMessage } from "./core-connection/hello.ts";

/** The agent's package.json, one folder above both src/ and dist/: it holds the version. */
const PACKAGE_FILE = new URL("../package.json", import.meta.url);

/** Longest wait for a graceful shutdown before the process is forced to exit. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long or failed. */
const EXIT_CODE_FORCED = 1;

const config = readConfig(process.env);
const { version } = JSON.parse(readFileSync(PACKAGE_FILE, "utf8")) as { version: string };
const instanceId = randomUUID();
const startedAt = new Date().toISOString();

/** The agent's core token, reread on each call so that a rotated token needs no restart. */
function readCoreToken(): string | undefined {
  return readSecret(config.secretsDir, CORE_TOKEN_FILE);
}

const connection = new CoreConnection({
  url: config.coreUrl,
  hello: helloMessage(config.agent, version, instanceId),
  readToken: readCoreToken,
});

const app: NestExpressApplication = await NestFactory.create<NestExpressApplication>(
  AgentModule.register({
    readToken: readCoreToken,
    missing: () => listMissingRequirements(readCoreToken, homedir()),
    status: () => ({
      agent: config.agent,
      agentVersion: version,
      protocolVersion: PROTOCOL_VERSION,
      instanceId,
      startedAt,
      connection: connection.state,
    }),
    connection,
  }),
  { logger: new JsonLogger() },
);
prepareApp(app);
await app.listen(config.httpPort);
log("info", "agent started", {
  agent: config.agent,
  port: config.httpPort,
  version,
  instanceId,
  core: config.coreUrl,
});

let isShuttingDown = false;

/** Closes the connection to the core and the HTTP API, then exits. */
async function shutdown(signal: string): Promise<void> {
  if (!isShuttingDown) {
    isShuttingDown = true;
    log("info", "shutting down", { signal });
    setTimeout(() => {
      process.exit(EXIT_CODE_FORCED);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // Nest runs the shutdown hooks first (the connection to the core), then closes the HTTP server.
    await app.close();
    process.exit(EXIT_CODE_CLEAN);
  }
}

/** Runs the shutdown for this signal, and forces the exit if it fails. */
function onSignal(signal: string): void {
  shutdown(signal).catch((error: unknown) => {
    log("error", "shutdown failed", { error: String(error) });
    process.exit(EXIT_CODE_FORCED);
  });
}

// Graceful shutdown: Kubernetes, Docker and systemd send SIGTERM before killing the process.
process.on("SIGTERM", () => {
  onSignal("SIGTERM");
});
process.on("SIGINT", () => {
  onSignal("SIGINT");
});
