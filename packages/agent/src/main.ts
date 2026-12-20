#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { serve } from "@hono/node-server";
import { PROTOCOL_VERSION } from "@shepod/agent-protocol";
import { readConfig } from "./config.ts";
import { CoreConnection } from "./connection.ts";
import { helloMessage } from "./hello.ts";
import { createHttpApp } from "./http.ts";
import { log } from "./log.ts";
import { readSecret } from "./secrets.ts";

const config = readConfig(process.env);
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as {
  version: string;
};
const instanceId = randomUUID();
const startedAt = new Date().toISOString();
const readToken = () => readSecret(config.secretsDir, "core_token");

const connection = new CoreConnection({
  url: config.coreUrl,
  hello: helloMessage(config.agent, version, instanceId),
  readToken,
});

function missing(): string[] {
  const names: string[] = [];
  if (!readToken()) names.push("secret core_token");
  try {
    accessSync(homedir(), constants.W_OK);
  } catch {
    names.push(`writable home ${homedir()}`);
  }
  return names;
}

const app = createHttpApp({
  readToken,
  missing,
  status: () => ({
    agent: config.agent,
    agentVersion: version,
    protocolVersion: PROTOCOL_VERSION,
    instanceId,
    startedAt,
    connection: connection.state,
  }),
});

const http = serve({ fetch: app.fetch, port: config.httpPort }, (info) =>
  log("info", "agent started", {
    agent: config.agent,
    port: info.port,
    version,
    instanceId,
    core: config.coreUrl,
  }),
);
connection.start();

// Graceful shutdown: Kubernetes, Docker and systemd send SIGTERM before killing the process.
function shutdown(signal: string): void {
  log("info", "shutting down", { signal });
  setTimeout(() => process.exit(1), 10_000).unref();
  connection.stop();
  http.close(() => process.exit(0));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
