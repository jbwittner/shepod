import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createAgentServer } from "./agent-socket.ts";
import { coreTokensDir, databaseUrlFile, readConfig, readDatabaseUrl } from "./config.ts";
import { CoreModule, prepareApp } from "./core.module.ts";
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
// Read once: a missing or malformed URL stops the core here, before anything listens.
const databaseUrl = readDatabaseUrl(databaseUrlFile(config));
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
