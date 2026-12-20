import { serve } from "@hono/node-server";
import { PROTOCOL_VERSION } from "@shepod/agent-protocol";
import { createAgentServer } from "./agent-socket.ts";
import { createApp } from "./app.ts";
import { coreTokensDir, readConfig } from "./config.ts";
import { log } from "./log.ts";
import { AgentRegistry } from "./registry.ts";

const config = readConfig(process.env);
const registry = new AgentRegistry(coreTokensDir(config));
let shuttingDown = false;

const http = serve(
  {
    fetch: createApp({ registry, isShuttingDown: () => shuttingDown, staticDir: config.staticDir })
      .fetch,
    port: config.httpPort,
  },
  (info) =>
    log("info", "core started", {
      port: info.port,
      protocolVersion: PROTOCOL_VERSION,
      agents: registry.knownAgents(),
    }),
);

const agents = createAgentServer(registry);
agents.server.listen(config.agentPort, () =>
  log("info", "agent port open", { port: config.agentPort }),
);

// Graceful shutdown: Kubernetes and Docker send SIGTERM before killing the container.
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log("info", "shutting down", { signal });
  setTimeout(() => process.exit(1), 10_000).unref();
  await agents.close();
  http.close(() => process.exit(0));
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
