#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { getSessionInfo, query } from "@anthropic-ai/claude-agent-sdk";
import { JsonLogger, log, MessageType, PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { AgentModule, prepareApp } from "./agent.module.ts";
import { DEFAULT_QUESTION_TIMEOUT_SECONDS, readConfig } from "./config/config.ts";
import { listMissingRequirements } from "./config/requirements.ts";
import {
  AgentSecretEnv,
  type AgentSecrets,
  readClaudeToken,
  readCoreToken,
  readOpenaiKey,
} from "./config/secrets.ts";
import { announcedVersion } from "./config/version.ts";
import { CoreConnection } from "./core-connection/connection.ts";
import { helloMessage } from "./core-connection/hello.ts";
import { ClaudeDriver } from "./drivers/claude.ts";
import { subagentFiles } from "./drivers/claude-subagents.ts";
import { clearRemovedFolders } from "./profile/profile-folder.ts";
import { ProfileStore } from "./profile/profile-store.ts";
import { TurnRunner } from "./turns/turn-runner.ts";

/** The agent's package.json, one folder above both src/ and dist/: it holds the version. */
const PACKAGE_FILE = new URL("../package.json", import.meta.url);

/**
 * Longest wait for a graceful shutdown before the process is forced to exit: later than the 10 s
 * after which the runner gives up a driver that does not end.
 */
const SHUTDOWN_TIMEOUT_MS = 15_000;

/** Time between two checks of what the agent misses, which the core learns without a new connection. */
const MISSING_CHECK_INTERVAL_MS = 5000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long or failed. */
const EXIT_CODE_FORCED = 1;

const config = readConfig(process.env);
const secrets: AgentSecrets = {
  coreToken: readCoreToken(process.env),
  claudeToken: readClaudeToken(process.env),
  openaiKey: readOpenaiKey(process.env),
};
// Read once, then removed: child processes inherit the environment, never these variables.
delete process.env[AgentSecretEnv.coreToken];
delete process.env[AgentSecretEnv.claudeToken];
delete process.env[AgentSecretEnv.openaiKey];
const agentPackage = JSON.parse(readFileSync(PACKAGE_FILE, "utf8")) as { version: string };
const version = announcedVersion(agentPackage.version, import.meta.url);
const instanceId = randomUUID();
const startedAt = new Date().toISOString();

/** The agent's core token, read at startup: a new token needs a restart. */
function currentCoreToken(): string | undefined {
  return secrets.coreToken;
}

/** What this agent misses to work, or must remove, checked on each call. */
function currentMissing(): string[] {
  return listMissingRequirements(config, secrets, homedir());
}

clearRemovedFolders(homedir());
const profiles = new ProfileStore(homedir(), subagentFiles, config.provider);

const driver = new ClaudeDriver({
  // Never used when empty: the runner refuses the turns while the token is missing.
  token: secrets.claudeToken ?? "",
  environment: process.env,
  sdk: { query, getSessionInfo },
});

const runner = new TurnRunner({
  driver,
  home: homedir(),
  profiles,
  missing: currentMissing,
  // Never used when undefined: the runner refuses the turns while the variable is wrong.
  questionTimeout: config.questionTimeout ?? DEFAULT_QUESTION_TIMEOUT_SECONDS,
  model: config.model,
  send: (event) => {
    connection.send(event);
  },
});

const connection = new CoreConnection({
  url: config.coreUrl,
  hello: () =>
    helloMessage(
      config.agent,
      version,
      instanceId,
      currentMissing(),
      config.provider,
      config.model,
    ),
  readToken: currentCoreToken,
  onMessage: (message) => {
    if (message.type === MessageType.turnStart) {
      runner.start(message);
    } else if (message.type === MessageType.questionAnswer) {
      runner.answer(message);
    } else {
      runner.stop(message.turnId);
    }
  },
  onLost: () => {
    void runner.stopAll();
  },
  profiles,
});

const app: NestExpressApplication = await NestFactory.create<NestExpressApplication>(
  AgentModule.register({
    readToken: currentCoreToken,
    missing: currentMissing,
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

const missingTimer = setInterval(() => {
  // No models until Task 9 wires Codex's session, which alone knows them.
  connection.announce(currentMissing(), undefined);
}, MISSING_CHECK_INTERVAL_MS);

let isShuttingDown = false;

/** Closes the connection to the core, waits for the turns to stop, closes the HTTP API, then exits. */
async function shutdown(signal: string): Promise<void> {
  if (!isShuttingDown) {
    isShuttingDown = true;
    log("info", "shutting down", { signal });
    clearInterval(missingTimer);
    setTimeout(() => {
      process.exit(EXIT_CODE_FORCED);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // First, so that no turn starts any more; Nest's shutdown hook then finds it already closed.
    connection.stop();
    await runner.stopAll();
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
