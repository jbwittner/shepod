import { serve } from "@hono/node-server";
import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { createAgentServer } from "./agent-socket.ts";
import { createApp } from "./app.ts";
import { coreTokensDir, readConfig } from "./config.ts";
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

const app = createApp({
  registry,
  isShuttingDown: () => isShuttingDown,
  staticDir: config.staticDir,
});
const http = serve({ fetch: app.fetch, port: config.httpPort }, (info) => {
  const agents = registry.knownAgents();
  log("info", "core started", { port: info.port, protocolVersion: PROTOCOL_VERSION, agents });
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
    http.close(() => {
      process.exit(EXIT_CODE_CLEAN);
    });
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
