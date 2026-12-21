import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AgentRegistry } from "./agents/registry.ts";
import { JsonLogger } from "./common/json-logger.ts";
import { log } from "./common/log.ts";
import { coreTokensDir, databaseUrlFile, readConfig, readDatabaseUrl } from "./config/config.ts";
import { CoreModule, prepareApp } from "./core.module.ts";

/** Longest wait for a graceful shutdown before the process is forced to exit. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long or failed. */
const EXIT_CODE_FORCED = 1;

/** Exit code when the configuration prevents the core from starting. */
const EXIT_CODE_INVALID_CONFIGURATION = 1;

const config = readConfig(process.env);
// Read once: a missing or malformed URL stops the core here, before anything listens.
let databaseUrl = "";
try {
  databaseUrl = readDatabaseUrl(databaseUrlFile(config));
} catch (error: unknown) {
  // The message names the file, never the URL it holds.
  log("error", "core cannot start", { error: String(error) });
  process.exit(EXIT_CODE_INVALID_CONFIGURATION);
}
const registry = new AgentRegistry(coreTokensDir(config));
let isShuttingDown = false;

const app: NestExpressApplication = await NestFactory.create<NestExpressApplication>(
  CoreModule.register({ config, registry, databaseUrl }),
  { logger: new JsonLogger() },
);
prepareApp(app);
await app.listen(config.httpPort);
log("info", "core started", {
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
    // Nest runs the shutdown hooks first (ShutdownState, agents, Postgres), then closes the HTTP server.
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
