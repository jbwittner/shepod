import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createAgentServer } from "./agent-socket.ts";
import { coreTokensDir, databaseUrlFile, readConfig } from "./config.ts";
import { CoreModule, prepareApp } from "./core.module.ts";
import { DATABASE_CHECK_TIMEOUT_SECONDS, isDatabaseReady } from "./database.ts";
import { JsonLogger } from "./json-logger.ts";
import { log } from "./log.ts";
import { AgentRegistry } from "./registry.ts";

/** Longest wait for a graceful shutdown before the process is forced to exit. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long or failed. */
const EXIT_CODE_FORCED = 1;

const config = readConfig(process.env);
const registry = new AgentRegistry(coreTokensDir(config));
let isShuttingDown = false;

/** Whether Postgres answers now, read from the database_url secret on each call. */
function checkDatabase(): Promise<boolean> {
  return isDatabaseReady(databaseUrlFile(config), DATABASE_CHECK_TIMEOUT_SECONDS);
}

const app: NestExpressApplication = await NestFactory.create<NestExpressApplication>(
  CoreModule.register({ config, registry, databaseHealth: { isReady: checkDatabase } }),
  { logger: new JsonLogger() },
);
prepareApp(app);
await app.listen(config.httpPort);
log("info", "core started", {
  port: config.httpPort,
  protocolVersion: PROTOCOL_VERSION,
  agents: registry.knownAgents(),
});
// Only a yes or no: the URL holds the password and is never logged.
checkDatabase()
  .then((isReachable) => {
    log("info", "database checked", { isReachable });
  })
  .catch((error: unknown) => {
    log("error", "database check failed", { error: String(error) });
  });

const agentServer = createAgentServer(registry);
agentServer.server.listen(config.agentPort, () => {
  log("info", "agent port open", { port: config.agentPort });
});

/** Stops answering ready, closes the agents' connections then the HTTP server, and exits. */
async function shutdown(signal: string): Promise<void> {
  if (!isShuttingDown) {
    isShuttingDown = true;
    log("info", "shutting down", { signal });
    setTimeout(() => {
      process.exit(EXIT_CODE_FORCED);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    await agentServer.close();
    // Nest marks the core as shutting down first (ShutdownState), then closes the HTTP server.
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
