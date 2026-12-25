#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { getSessionInfo, query } from "@anthropic-ai/claude-agent-sdk";
import {
  type AgentEvent,
  AgentProvider,
  JsonLogger,
  log,
  MessageType,
  PROTOCOL_VERSION,
} from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { AgentModule, prepareApp } from "./agent.module.ts";
import { DEFAULT_QUESTION_TIMEOUT_SECONDS, readConfig } from "./config/config.ts";
import { DiskLock } from "./config/disk-lock.ts";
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
import { CodexDriver } from "./drivers/codex.ts";
import { createStartCodex } from "./drivers/codex-process.ts";
import { CodexSession } from "./drivers/codex-session.ts";
import { clearRemovedFolders } from "./profile/profile-folder.ts";
import { ProfileStore } from "./profile/profile-store.ts";
import type { AgentDriver } from "./turns/agent-driver.ts";
import { endTurns } from "./turns/end-turns.ts";
import { TurnRunner } from "./turns/turn-runner.ts";

/** The agent's package.json, one folder above both src/ and dist/: it holds the version. */
const PACKAGE_FILE = new URL("../package.json", import.meta.url);

/**
 * Longest wait for the turns and their driver at a shutdown: a little more than the 10 s after which
 * the runner gives up a driver, so that the driver is closed even then.
 */
const TURNS_END_TIMEOUT_MS = 11_000;

/** Longest wait for a graceful shutdown: 11 s for the turns, 4 s left. */
const SHUTDOWN_TIMEOUT_MS = 15_000;

/** The same with Codex: 11 s for the turns, 51 s for a renewal of its login, 12 s for its end, 1 s left. */
const CODEX_SHUTDOWN_TIMEOUT_MS = 75_000;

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
  return listMissingRequirements(config, secrets, homedir(), session?.missing() ?? []);
}

clearRemovedFolders(homedir());
const profiles = new ProfileStore(homedir(), subagentFiles, config.provider);

/** The only Codex of this agent and its login; undefined for another provider, which needs no lock. */
let session: CodexSession | undefined;
let driver: AgentDriver;
if (config.provider === AgentProvider.codex) {
  session = new CodexSession({
    home: homedir(),
    lock: new DiskLock(homedir()),
    startCodex: createStartCodex({ environment: process.env }),
  });
  driver = new CodexDriver({ session, home: homedir() });
} else if (config.provider === AgentProvider.claudeCode) {
  driver = new ClaudeDriver({
    // Never used when empty: the runner refuses the turns while the token is missing.
    token: secrets.claudeToken ?? "",
    environment: process.env,
    sdk: { query, getSessionInfo },
  });
} else {
  driver = {
    /** Never called: the runner refuses the turns while the provider is missing. */
    runTurn(): AsyncIterable<AgentEvent> {
      throw new Error("The agent has no provider.");
    },
    /** Does nothing: there is nothing to close. */
    close(): Promise<void> {
      return Promise.resolve();
    },
  };
}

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

const missingTimer = setInterval(() => {
  // No models for Claude Code: the core knows them by itself.
  connection.announce(currentMissing(), session?.models());
}, MISSING_CHECK_INTERVAL_MS);

let isShuttingDown = false;

/** Closes the connection to the core, ends the turns, then Codex, closes the HTTP API, then exits. */
async function shutdown(signal: string): Promise<void> {
  if (!isShuttingDown) {
    isShuttingDown = true;
    log("info", "shutting down", { signal });
    clearInterval(missingTimer);
    let timeoutMs = SHUTDOWN_TIMEOUT_MS;
    if (session !== undefined) {
      timeoutMs = CODEX_SHUTDOWN_TIMEOUT_MS;
    }
    setTimeout(() => {
      // In a container, Codex ends with it, even during a renewal. Elsewhere, its input is closed:
      // it then leaves by itself.
      process.exit(EXIT_CODE_FORCED);
    }, timeoutMs).unref();
    // First, so that no turn starts any more; Nest's shutdown hook then finds it already closed.
    connection.stop();
    await endTurns(runner, driver, TURNS_END_TIMEOUT_MS);
    // Even if a turn was given up: this waits for a renewal of the login, then ends Codex.
    await session?.close();
    // Last: the health checks answer until then.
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

// Before /readyz and the core can ask what is missing, which would seem to be nothing; and after the
// signals above, so that a shutdown never cuts a renewal that Codex makes at its start.
session?.start();

try {
  await app.listen(config.httpPort);
  log("info", "agent started", {
    agent: config.agent,
    port: config.httpPort,
    version,
    instanceId,
    core: config.coreUrl,
  });
} catch (error: unknown) {
  // The port may be taken: Codex is closed first, since it may be renewing its login.
  log("error", "agent cannot start", { error: String(error) });
  connection.stop();
  await session?.close();
  process.exit(EXIT_CODE_FORCED);
}
