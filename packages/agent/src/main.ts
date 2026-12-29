#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { deleteSession, getSessionInfo, query } from "@anthropic-ai/claude-agent-sdk";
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
import { ChangesReader, type ChangesReaderOptions } from "./changes/changes-reader.ts";
import { LossReader } from "./changes/loss-reader.ts";
import { DEFAULT_QUESTION_TIMEOUT_SECONDS, readConfig } from "./config/config.ts";
import { CLAUDE_FOLDER } from "./config/credentials.ts";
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
import { AttachmentReceiver } from "./core-connection/attachment-receiver.ts";
import {
  CoreConnection,
  type FolderAnswer,
  type FolderRequest,
} from "./core-connection/connection.ts";
import { helloMessage } from "./core-connection/hello.ts";
import { ConversationRemover, type SessionKeeper } from "./deletion/conversation-remover.ts";
import { ClaudeDriver } from "./drivers/claude.ts";
import { ClaudeSessions } from "./drivers/claude-sessions.ts";
import { subagentFiles } from "./drivers/claude-subagents.ts";
import { CodexDriver } from "./drivers/codex.ts";
import { createStartCodex } from "./drivers/codex-process.ts";
import { CodexSession } from "./drivers/codex-session.ts";
import { codexSubagentFiles } from "./drivers/codex-subagent-files.ts";
import { CodexThreads, logLeftThread } from "./drivers/codex-threads.ts";
import { Shutdown } from "./lifecycle/shutdown.ts";
import { clearRemovedFolders } from "./profile/profile-folder.ts";
import { ProfileStore } from "./profile/profile-store.ts";
import type { AgentDriver } from "./turns/agent-driver.ts";
import { TurnOutbox } from "./turns/turn-outbox.ts";
import { TurnRunner } from "./turns/turn-runner.ts";

/** The agent's package.json, one folder above both src/ and dist/: it holds the version. */
const PACKAGE_FILE = new URL("../package.json", import.meta.url);

/** Time between two checks of what the agent misses, which the core learns without a new connection. */
const MISSING_CHECK_INTERVAL_MS = 5000;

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
/** Writes the sub-agents of a profile as the provider reads them. */
let writeSubagents = subagentFiles;
if (config.provider === AgentProvider.codex) {
  writeSubagents = codexSubagentFiles;
}
const profiles = new ProfileStore(homedir(), writeSubagents, config.provider);

/** What no event may show, beside the credential of the provider. */
const otherTokens: string[] = [];
if (secrets.coreToken !== undefined) {
  otherTokens.push(secrets.coreToken);
}

/** The only Codex of this agent and its login; undefined for another provider, which needs no lock. */
let session: CodexSession | undefined;
let driver: AgentDriver;
/** Deletes the Codex thread of a conversation; without Codex, only says that one stays. */
let codexSessions: SessionKeeper = {
  deleteSession: (conversationId) => {
    logLeftThread(new CodexThreads(homedir()), conversationId);
    return Promise.resolve();
  },
};
if (config.provider === AgentProvider.codex) {
  session = new CodexSession({
    home: homedir(),
    lock: new DiskLock(homedir()),
    startCodex: createStartCodex({ environment: process.env }),
    onQuota: (reading) => connection.sendQuota(reading),
  });
  const codexDriver = new CodexDriver({ session, home: homedir(), otherTokens });
  driver = codexDriver;
  codexSessions = codexDriver;
} else if (config.provider === AgentProvider.claudeCode) {
  driver = new ClaudeDriver({
    // Never used when empty: the runner refuses the turns while the token is missing.
    token: secrets.claudeToken ?? "",
    otherTokens,
    environment: process.env,
    sdk: { query, getSessionInfo },
    onQuota: (reading) => connection.sendQuota(reading),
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

const runner: TurnRunner = new TurnRunner({
  driver,
  home: homedir(),
  profiles,
  attachments: new AttachmentReceiver({
    home: homedir(),
    coreUrl: config.coreUrl,
    readToken: currentCoreToken,
  }),
  missing: currentMissing,
  // Never used when undefined: the runner refuses the turns while the variable is wrong.
  questionTimeout: config.questionTimeout ?? DEFAULT_QUESTION_TIMEOUT_SECONDS,
  model: config.model,
  send: (report) => {
    outbox.add(report);
  },
});

/** Where the folders of the conversations are, and the tokens of now, which no answer may show. */
const folderOptions: ChangesReaderOptions = {
  home: homedir(),
  tokens: () => {
    const tokens = [...otherTokens, ...(session?.tokens() ?? [])];
    if (secrets.claudeToken !== undefined) {
      tokens.push(secrets.claudeToken);
    }
    return tokens;
  },
};
const changes = new ChangesReader(folderOptions);
const loss = new LossReader(folderOptions);

/** Deletes the sessions of both providers: the agent may have changed its own. */
const remover = new ConversationRemover({
  home: homedir(),
  turns: runner,
  sessions: [
    new ClaudeSessions(
      { getSessionInfo, deleteSession },
      config.claudeConfigDir ?? join(homedir(), CLAUDE_FOLDER),
    ),
    codexSessions,
  ],
});

/** Does what the core asks about the folder of a conversation; never rejects. */
function answerAboutFolder(request: FolderRequest): Promise<FolderAnswer> {
  let answer: Promise<FolderAnswer>;
  if (request.type === MessageType.changesRequest) {
    answer = changes.answer(request);
  } else if (request.type === MessageType.lossRequest) {
    answer = loss.answer(request);
  } else {
    answer = remover.delete(request.conversationId);
  }
  return answer;
}

const outbox: TurnOutbox = new TurnOutbox({
  send: (event) => connection.send(event),
  stopTurn: (turnId) => {
    runner.stop(turnId);
  },
  onGiveUp: () => {
    void runner.stopAll();
    // Its hello may name the turns just given up, which the core would go on with.
    connection.abortOpening();
  },
});

const connection: CoreConnection = new CoreConnection({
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
      if (outbox.open(message.turnId)) {
        runner.start(message);
      }
    } else if (message.type === MessageType.turnAck) {
      outbox.acknowledge(message);
    } else if (message.type === MessageType.questionAnswer) {
      runner.answer(message);
    } else {
      runner.stop(message.turnId);
    }
  },
  turns: () => outbox.turnsToName(),
  onWelcome: (turns) => outbox.resume(turns),
  onLost: () => {
    outbox.lose();
  },
  answer: answerAboutFolder,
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

const shutdown = new Shutdown({
  stopChecks: () => {
    clearInterval(missingTimer);
  },
  connection,
  runner,
  driver,
  session,
  closeApi: () => app.close(),
  exit: (code) => {
    process.exit(code);
  },
});

// Graceful shutdown: Kubernetes, Docker and systemd send SIGTERM before killing the process.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void shutdown.stop(signal);
  });
}
// Node would end at once, and cut a renewal of Codex's login.
for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (error: unknown) => {
    void shutdown.crash(error);
  });
}

// Before /readyz and the core can ask what is missing, which would seem to be nothing; and after the
// handlers above, so that a shutdown never cuts a renewal that Codex makes at its start.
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
  await shutdown.fail("the HTTP API did not start");
}
