/** An agent of the check with the real Codex: the real runner, driver and session, in a temporary home. */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import {
  type AgentEvent,
  AgentEventKind,
  AgentProvider,
  type AgentSettings,
  type ConfigurationMessage,
  DIGEST_ALGORITHM,
  isFinalEvent,
  MessageType,
  type QuestionReply,
  type QuotaReading,
  type Subagent,
  type TurnStart,
} from "@jbwittner/shepod-common";

import { DEFAULT_QUESTION_TIMEOUT_SECONDS, type QuestionTimeout } from "../src/config/config.ts";
import { DiskLock } from "../src/config/disk-lock.ts";
import { CodexDriver } from "../src/drivers/codex.ts";
import type { CodexProcess, StartCodex } from "../src/drivers/codex-process.ts";
import { CodexSession } from "../src/drivers/codex-session.ts";
import { codexSubagentFiles } from "../src/drivers/codex-subagent-files.ts";
import { ProfileStore } from "../src/profile/profile-store.ts";
import type { ReceivedAttachment } from "../src/turns/agent-driver.ts";
import { TurnRunner } from "../src/turns/turn-runner.ts";
import {
  createLocalStartCodex,
  type FakeChatgpt,
  type FakeChatgptOptions,
  type FakeLogin,
  type ModelReply,
  startFakeChatgpt,
  writeLogin,
} from "./fake-chatgpt.ts";
import { keepRunning, listDescendants, type RunningProcess } from "./processes.ts";

/** The model that is asked for: the real one offers the questions. */
export const MODEL = "gpt-6.3-astra";

/** A made-up token of the agent for the core, which no event may show. */
export const CORE_TOKEN = "made-up-core-Zq7Xw2Vt9Rp4Lm8Kj3Hs6";

/** The folder for the temporary files of Codex, in the home that is deleted. */
export const TEMPORARY_FOLDER = "tmp";

const HOUR_S = 3_600;

/** How long a login lives, when a check does not need a shorter one. */
export const LOGIN_LIFETIME_S = 24 * HOUR_S;

/** Between two looks at what is waited for, and the longest wait for it. */
const LOOK_INTERVAL_MS = 20;
const WAIT_TIMEOUT_MS = 30_000;

/** The time left to a process to end, once nothing keeps it. */
const PROCESS_END_TIMEOUT_MS = 2_000;

/** One turn, and what was seen of it. */
export type ObservedTurn = {
  conversationId: string;
  turnId: string;
  events: AgentEvent[];
  /** Resolves to the final event. */
  ended: Promise<AgentEvent>;
};

/** What a check puts in the profile of the agent. */
export type BenchProfile = {
  soul?: string | undefined;
  /** The description of each skill, by name; undefined writes a skill without the header it needs. */
  skills?: Record<string, string | undefined>;
  maxTurns?: number;
  subagents?: Subagent[];
};

export type BenchOptions = {
  /** What the fake model answers to each request, in order; it then says that it is done. */
  replies?: (ModelReply | undefined)[];
  /** In place of the replies, when they depend on the request. */
  reply?: FakeChatgptOptions["reply"];
  beforeRenewal?: () => Promise<unknown>;
  isLoginServerDown?: () => boolean;
  questionTimeout?: QuestionTimeout;
  /** The lifetime of the login that is there at the start; without it, there is none. */
  lifetimeS?: number | undefined;
  /** Those of a fake ChatGPT of another process, in place of the bench's own. */
  addresses?: Pick<FakeChatgpt, "settings" | "extraEnvironment">;
  /** TOML values by name, which win over those of the fake ChatGPT. */
  settings?: Record<string, string>;
  /** Added to the environment of the agent. */
  environment?: Record<string, string>;
  /** Called right before each request to Codex, once the agent has nothing more to do for it. */
  onRequest?: (method: string) => void;
  /** Called as soon as Codex answered the start of a turn. */
  onTurnAnswered?: (turnId: string) => void;
  /** Called with each event of the turns. */
  onEvent?: (turnId: string, event: AgentEvent) => void;
  /** Called with each line that the agent logs. */
  onLog?: (line: string) => void;
};

/** Resolves once this is true; throws, naming it, when it does not come. */
export async function waitFor(name: string, isTrue: () => boolean): Promise<void> {
  const deadline = performance.now() + WAIT_TIMEOUT_MS;
  while (!isTrue()) {
    if (performance.now() > deadline) {
      throw new Error(`waited in vain for ${name}`);
    }
    await pause(LOOK_INTERVAL_MS);
  }
}

/** The answer by which the model runs this command, and waits for it no longer than this if it is said. */
export function runCommand(command: string, waitMs?: number): ModelReply {
  const parameters = JSON.stringify({ cmd: command, yield_time_ms: waitMs });
  const program = `text(JSON.stringify(await tools.exec_command(${parameters})))`;
  return { call: { name: "exec", input: program } };
}

/** The text that the user reads in these events. */
export function readText(events: AgentEvent[]): string {
  let text = "";
  for (const event of events) {
    if (event.kind === AgentEventKind.textDelta) {
      text += event.text;
    }
  }
  return text;
}

/** The digest by which the core names a content or a configuration. */
function digestOf(text: string): string {
  return createHash(DIGEST_ALGORITHM).update(text).digest("hex");
}

/** An agent with its fake ChatGPT, which can be stopped and started again on the same home. */
export class CodexBench {
  readonly home: string;
  readonly api: FakeChatgpt;
  /** Every line that the agent logged. */
  readonly logs: string[] = [];
  readonly turns: ObservedTurn[] = [];
  /** The notifications of every Codex, in order. */
  readonly notifications: { method: string; params: unknown }[] = [];
  /** The readings of the quotas, in order. */
  readonly quotas: QuotaReading[] = [];
  /** How many times Codex was started. */
  starts = 0;
  readonly #options: BenchOptions;
  /** What resolves the end of each turn. */
  readonly #endings = new Map<string, PromiseWithResolvers<AgentEvent>>();
  /** The last configuration that the core sent, if any: it sends it again after a restart. */
  #configuration: ConfigurationMessage | undefined;
  #profiles: ProfileStore;
  #session: CodexSession;
  #driver: CodexDriver;
  /** The files of the last message: they are on the disk already. */
  #attachments: ReceivedAttachment[] = [];
  #runner: TurnRunner;

  /** An agent that is not started. */
  private constructor(home: string, api: FakeChatgpt, options: BenchOptions) {
    this.home = home;
    this.api = api;
    this.#options = options;
    this.#profiles = this.#createProfiles();
    this.#session = this.#createSession();
    this.#driver = new CodexDriver({ session: this.#session, home, otherTokens: [CORE_TOKEN] });
    this.#runner = this.#createRunner();
  }

  /** Starts an agent in this home; its lines are kept instead of being written. */
  static async start(home: string, options: BenchOptions = {}): Promise<CodexBench> {
    const replies = [...(options.replies ?? [])];
    const hasReplies = replies.length > 0;
    const api = await startFakeChatgpt({
      reply: (request, index) => {
        let reply: ReturnType<FakeChatgptOptions["reply"]> = { text: ["Done", "."] };
        if (options.reply !== undefined) {
          reply = options.reply(request, index);
        } else if (hasReplies && index < replies.length) {
          reply = replies[index];
        }
        return reply;
      },
      beforeRenewal: async () => {
        await options.beforeRenewal?.();
      },
      isLoginServerDown: () => options.isLoginServerDown?.() === true,
    });
    mkdirSync(join(home, TEMPORARY_FOLDER), { recursive: true });
    const bench = new CodexBench(home, api, options);
    console.log = (line: string): void => {
      bench.logs.push(line);
      options.onLog?.(line);
    };
    // A key that is there without a value is no login.
    const hasLogin = !("lifetimeS" in options) || options.lifetimeS !== undefined;
    if (hasLogin) {
      bench.logIn(api.createLogin(options.lifetimeS ?? LOGIN_LIFETIME_S));
    }
    bench.#session.start();
    return bench;
  }

  /** Puts this login in the home, as `codex login` does. */
  logIn(login: FakeLogin): void {
    writeLogin(this.home, login);
  }

  /** What the agent misses. */
  missing(): string[] {
    return this.#session.missing();
  }

  /** Gives this profile to the agent, as the core does; the next messages follow it. */
  install({ soul, skills = {}, maxTurns, subagents = [] }: BenchProfile): void {
    const settings: AgentSettings = { effort: "medium" };
    if (maxTurns !== undefined) {
      settings.maxTurns = maxTurns;
    }
    const files = Object.entries(skills).map(([name, description]) => {
      let text = "Do it.";
      if (description !== undefined) {
        text = `---\nname: ${name}\ndescription: ${description}\n---\n${text}`;
      }
      const content = Buffer.from(text).toString("base64");
      const path = `skills/${name}/SKILL.md`;
      return { path, isExecutable: false, content, digest: digestOf(content) };
    });
    const id = digestOf(JSON.stringify([settings, soul, subagents, files]));
    const type = MessageType.configuration;
    this.#configuration = { type, id, settings, soul, subagents, files };
    this.#profiles.install(this.#configuration);
  }

  /** Gives a message to the agent; the conversation is a new one, unless this turn is given. */
  send(
    text: string,
    former?: ObservedTurn,
    conversationId: string = former?.conversationId ?? randomUUID(),
    attachments: ReceivedAttachment[] = [],
  ): ObservedTurn {
    const ended = Promise.withResolvers<AgentEvent>();
    const turn: ObservedTurn = {
      conversationId,
      turnId: randomUUID(),
      events: [],
      ended: ended.promise,
    };
    this.turns.push(turn);
    this.#endings.set(turn.turnId, ended);
    this.#attachments = attachments;
    const start: TurnStart = {
      type: MessageType.turnStart,
      conversationId: turn.conversationId,
      turnId: turn.turnId,
      text,
      hasHistory: former !== undefined,
      configurationId: this.#configuration?.id,
    };
    if (attachments.length > 0) {
      // Not looked at: the bench gives those above.
      start.attachments = [];
    }
    this.#runner.start(start);
    return turn;
  }

  /** Deletes the thread of this conversation, as the agent does when the conversation is deleted. */
  async deleteSession(conversationId: string): Promise<void> {
    await this.#driver.deleteSession(conversationId);
  }

  /** Stops this turn, as the user does. */
  stop(turnId: string): void {
    this.#runner.stop(turnId);
  }

  /** Answers this question, as the user does. */
  answer(turnId: string, questionId: string, reply: QuestionReply): void {
    this.#runner.answer({ type: MessageType.questionAnswer, turnId, questionId, reply });
  }

  /** The folder of this conversation. */
  folderOf(conversationId: string): string {
    return join(this.home, "sessions", conversationId);
  }

  /** Ends the agent as its shutdown does, then gives the processes that it left. */
  async shutDown(): Promise<RunningProcess[]> {
    const started = listDescendants(process.pid);
    this.#session.prepareClose();
    await this.#runner.stopAll();
    await this.#driver.close();
    await this.#session.close();
    const deadline = performance.now() + PROCESS_END_TIMEOUT_MS;
    while (keepRunning(started).length > 0 && performance.now() < deadline) {
      await pause(LOOK_INTERVAL_MS);
    }
    return keepRunning(started);
  }

  /** Ends the agent and starts another one on the same home; gives the processes left by the first. */
  async restart(): Promise<RunningProcess[]> {
    const left = await this.shutDown();
    this.#profiles = this.#createProfiles();
    this.#session = this.#createSession();
    this.#driver = new CodexDriver({
      session: this.#session,
      home: this.home,
      otherTokens: [CORE_TOKEN],
    });
    this.#runner = this.#createRunner();
    this.#session.start();
    return left;
  }

  /** The profile on the disk of this home, with the last configuration if there is one. */
  #createProfiles(): ProfileStore {
    const profiles = new ProfileStore(this.home, codexSubagentFiles, AgentProvider.codex);
    if (this.#configuration !== undefined) {
      profiles.install(this.#configuration);
    }
    return profiles;
  }

  /** A session whose Codex talks to the fake ChatGPT. */
  #createSession(): CodexSession {
    const { settings, extraEnvironment } = this.#options.addresses ?? this.api;
    // Never the environment of whoever runs the check: it may hold a real token.
    const environment = {
      PATH: process.env["PATH"],
      TMPDIR: join(this.home, TEMPORARY_FOLDER),
      ...this.#options.environment,
    };
    const startCodex = createLocalStartCodex({
      environment,
      // The home is thus in the arguments of Codex, by which its process is found.
      settings: {
        ...settings,
        "model_providers.fake.name": JSON.stringify(this.home),
        ...this.#options.settings,
      },
      extraEnvironment,
    });
    return new CodexSession({
      home: this.home,
      lock: new DiskLock(this.home),
      startCodex: this.#watch(startCodex),
      onQuota: (reading) => {
        this.quotas.push(reading);
        return true;
      },
    });
  }

  /** The same start of Codex, whose notifications and answers are looked at. */
  #watch(startCodex: StartCodex): StartCodex {
    return async (home, signal): Promise<CodexProcess> => {
      const codex = await startCodex(home, signal);
      this.starts += 1;
      const { client } = codex;
      client.onNotification((method, params) => {
        this.notifications.push({ method, params });
      });
      const request = client.request.bind(client);
      client.request = async (method, params, timeoutMs): Promise<unknown> => {
        this.#options.onRequest?.(method);
        const answer = await request(method, params, timeoutMs);
        if (method === "turn/start") {
          this.#options.onTurnAnswered?.(this.turns.at(-1)?.turnId ?? "");
        }
        return answer;
      };
      return codex;
    };
  }

  /** The runner of the turns, as in the agent. */
  #createRunner(): TurnRunner {
    return new TurnRunner({
      driver: this.#driver,
      home: this.home,
      profiles: this.#profiles,
      attachments: { receive: () => Promise.resolve(this.#attachments) },
      missing: () => this.missing(),
      questionTimeout: this.#options.questionTimeout ?? DEFAULT_QUESTION_TIMEOUT_SECONDS,
      model: MODEL,
      send: ({ turnId, event }) => {
        this.turns.find((turn) => turn.turnId === turnId)?.events.push(event);
        this.#options.onEvent?.(turnId, event);
        if (isFinalEvent(event)) {
          this.#endings.get(turnId)?.resolve(event);
        }
      },
    });
  }
}
