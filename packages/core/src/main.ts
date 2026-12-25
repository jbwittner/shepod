import { JsonLogger, log, PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { AgentRegistry } from "./agents/registry.ts";
import { readConfig } from "./config/config.ts";
import {
  CoreSecretEnv,
  readCoreTokens,
  readDatabaseUrl,
  readFrontToken,
  readRepositoryToken,
} from "./config/secrets.ts";
import { CoreModule, listenForFront, prepareApp } from "./core.module.ts";

/** Longest wait for a graceful shutdown before the process is forced to exit. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long or failed. */
const EXIT_CODE_FORCED = 1;

/** Exit code when the configuration prevents the core from starting. */
const EXIT_CODE_INVALID_CONFIGURATION = 1;

const config = readConfig(process.env);
// Read once: a missing or malformed secret stops the core here, before anything listens.
let databaseUrl = "";
let coreTokens = new Map<string, string>();
let frontToken = "";
let repositoryToken: string | undefined;
try {
  databaseUrl = readDatabaseUrl(process.env);
  coreTokens = readCoreTokens(process.env);
  frontToken = readFrontToken(process.env);
  repositoryToken = readRepositoryToken(process.env);
} catch (error: unknown) {
  // The message names the variable, never the value it holds.
  log("error", "core cannot start", { error: String(error) });
  process.exit(EXIT_CODE_INVALID_CONFIGURATION);
}
// Removed once read, so that no child process or dependency finds them in the environment.
delete process.env[CoreSecretEnv.databaseUrl];
delete process.env[CoreSecretEnv.coreTokens];
delete process.env[CoreSecretEnv.frontToken];
delete process.env[CoreSecretEnv.repositoryToken];
// Only a file can change while the core runs: the variable is gone.
let rereadTokens: (() => Map<string, string>) | undefined;
if (config.coreTokensFile !== undefined) {
  rereadTokens = (): Map<string, string> => readCoreTokens(process.env);
}
const registry = new AgentRegistry(coreTokens, rereadTokens);
let isShuttingDown = false;

const app: NestExpressApplication = await NestFactory.create<NestExpressApplication>(
  CoreModule.register({ config, registry, databaseUrl, frontToken, repositoryToken }),
  { logger: new JsonLogger() },
);
prepareApp(app);
await listenForFront(app, config);
log("info", "core started", {
  address: config.httpAddress,
  port: config.httpPort,
  protocolVersion: PROTOCOL_VERSION,
  agents: registry.knownAgents(),
});

/** Stops answering ready, closes the agents' connections, Postgres and the HTTP server, and exits. */
async function shutdown(signal: string): Promise<void> {
  if (!isShuttingDown) {
    isShuttingDown = true;
    log("info", "shutting down", { signal });
    setTimeout(() => {
      process.exit(EXIT_CODE_FORCED);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // Nest closes the conversations and the browsers' streams first, then runs the other hooks
    // (ShutdownState and the agents, then Postgres), and closes the HTTP server last.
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

// Graceful shutdown: Kubernetes and Docker send SIGTERM before killing the container.
process.on("SIGTERM", () => {
  onSignal("SIGTERM");
});
process.on("SIGINT", () => {
  onSignal("SIGINT");
});
