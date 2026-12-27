import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import {
  type AgentEvent,
  type ConversationEvent,
  type CoreMessage,
  CoreMessageSchema,
  type Hello,
  PROTOCOL_VERSION,
  type TurnEvent,
} from "@jbwittner/shepod-common";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { AgentSocketService } from "../../src/agents/agent-socket.service.ts";
import { AGENT_REGISTRY, AgentRegistry } from "../../src/agents/registry.ts";
import type { CoreConfig } from "../../src/config/config.ts";
import { ConversationStore } from "../../src/conversations/conversation-store.ts";
import { ConversationsService } from "../../src/conversations/conversations.service.ts";
import {
  agentTokens,
  BASE_PROFILE,
  type GitHost,
  helloOf,
  questionOf,
  type RunningCore,
  startCore,
  startGitHost,
  startPostgres,
  testConfig,
} from "../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/**
 * Longest run of a test. A core reads its configuration 2 s after its start, when Postgres was not open
 * yet: a test that starts two of them takes more than the 5 s of Vitest on a slow machine.
 */
const TEST_TIMEOUT_MS = 30_000;

/** Longest wait for something to cross the WebSocket and Postgres. */
const ARRIVAL_LIMIT = { timeout: 10_000 };

/** A write that lasts longer than a shutdown that waits for none. */
const SLOW_WRITE_MS = 300;

/** The process of the agent, which outlives the core's. */
const INSTANCE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

let postgres: StartedPostgreSqlContainer;
let core: RunningCore | undefined;
let agent: KeepingAgent;
let host: GitHost | undefined;

/**
 * An agent of the contract: it numbers its events, keeps them until they are acknowledged, names its
 * turns in its hello, and sends again what follows the number of the welcome.
 */
class KeepingAgent {
  instanceId = INSTANCE_ID;
  /** True while what the core sends is lost on the way. */
  isDeaf = false;
  /** Every message of the core, all connections together. */
  readonly messages: CoreMessage[] = [];
  readonly #kept = new Map<string, { last: number; events: TurnEvent[] }>();
  #socket: WebSocket | undefined;

  /** Connects to this core; resolves once it is welcomed. */
  async connect(running: RunningCore, overrides: Partial<Hello> = {}): Promise<void> {
    const { port } = running.app.get(AgentSocketService);
    const headers = { authorization: "Bearer token-demo" };
    const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
    this.#socket = socket;
    socket.on("error", () => {});
    socket.on("open", () => {
      const turns = [...this.#kept.keys()];
      socket.send(JSON.stringify(helloOf({ instanceId: this.instanceId, turns, ...overrides })));
    });
    await new Promise<void>((resolve) => {
      socket.on("message", (data) => {
        // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
        // eslint-disable-next-line @typescript-eslint/no-base-to-string
        const message = CoreMessageSchema.parse(JSON.parse(data.toString()));
        this.messages.push(message);
        if (!this.isDeaf) {
          this.#handle(message);
        }
        if (message.type === "welcome") {
          resolve();
        }
      });
    });
  }

  /** Cuts the connection without a word, as a network does. */
  cut(): void {
    this.#socket?.terminate();
  }

  /** Reports this event of a turn, now or at the next welcome. */
  report(turnId: string, event: AgentEvent): void {
    const kept = this.#kept.get(turnId) ?? { last: 0, events: [] };
    this.#kept.set(turnId, kept);
    kept.last += 1;
    const message: TurnEvent = { type: "turn_event", turnId, sequence: kept.last, event };
    kept.events.push(message);
    this.#send(message);
  }

  /** Tells the models it offers, as Codex does once it knows them. */
  offer(model: string): void {
    const models = [{ name: model, efforts: [] }];
    this.#socket?.send(JSON.stringify({ type: "agent_update", missing: [], models }));
  }

  /** Reports a piece of text. */
  say(turnId: string, text: string): void {
    this.report(turnId, { kind: "text_delta", text });
  }

  /** The turn_start messages received, in order. */
  starts(): { turnId: string; text: string }[] {
    return this.messages.filter((message) => message.type === "turn_start");
  }

  /** The turns it was asked to stop, in order. */
  stops(): string[] {
    const stops = this.messages.filter((message) => message.type === "turn_stop");
    return stops.map(({ turnId }) => turnId);
  }

  /** How many events the core has not acknowledged. */
  get keptCount(): number {
    return [...this.#kept.values()].reduce((count, { events }) => count + events.length, 0);
  }

  /** Follows the rules of the contract for this message of the core. */
  #handle(message: CoreMessage): void {
    if (message.type === "turn_start") {
      this.#kept.set(message.turnId, { last: 0, events: [] });
    } else if (message.type === "turn_ack") {
      this.#settle(message.turnId, message.sequence);
    } else if (message.type === "welcome") {
      const settled = new Map(message.turns?.map(({ turnId, sequence }) => [turnId, sequence]));
      for (const [turnId, { events }] of this.#kept) {
        const sequence = settled.get(turnId);
        if (sequence === undefined) {
          this.#kept.delete(turnId);
        } else {
          for (const event of events.filter((one) => one.sequence > sequence)) {
            this.#send(event);
          }
          this.#settle(turnId, sequence);
        }
      }
    }
  }

  /** Forgets the events of this turn up to this number. */
  #settle(turnId: string, sequence: number): void {
    const kept = this.#kept.get(turnId);
    if (kept !== undefined) {
      const last = kept.events.at(-1);
      kept.events = kept.events.filter((event) => event.sequence > sequence);
      const isOver =
        last !== undefined &&
        ["completed", "stopped", "failed"].includes(last.event.kind) &&
        kept.events.length === 0;
      if (isOver) {
        this.#kept.delete(turnId);
      }
    }
  }

  /** Sends this event if the connection is open. */
  #send(event: TurnEvent): void {
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(JSON.stringify(event));
    }
  }
}

beforeAll(async () => {
  postgres = await startPostgres();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await postgres.stop();
});

afterEach(async () => {
  agent.cut();
  await core?.close();
  core = undefined;
  await host?.close();
  host = undefined;
  vi.restoreAllMocks();
});

/** Starts a core on the database, in place of the one before, which is closed first; it may follow a repository. */
async function startNextCore(
  configurationRepository?: CoreConfig["configurationRepository"],
): Promise<RunningCore> {
  await core?.close();
  core = await startCore({
    config: testConfig({ configurationRepository }),
    registry: new AgentRegistry(agentTokens({ demo: "token-demo" })),
    databaseHealth: undefined,
    conversationStore: undefined,
    configurationStore: undefined,
    quotaStore: undefined,
    databaseUrl: postgres.getConnectionUri(),
    databaseRetryDelayMs: 100,
  });
  return core;
}

/** The conversations of a core. */
function conversationsOf(running: RunningCore): ConversationsService {
  return running.app.get(ConversationsService);
}

/** Starts a core, connects a new agent to it and gives it a message; resolves once it has the turn. */
async function startTurn(): Promise<{ running: RunningCore; id: string; turnId: string }> {
  vi.spyOn(console, "log").mockImplementation(() => {});
  agent = new KeepingAgent();
  const running = await startNextCore();
  await agent.connect(running);
  const { id } = await conversationsOf(running).create("demo", "One");
  const turnId = await vi.waitFor(() => {
    expect(agent.starts()).toHaveLength(1);
    return agent.starts()[0]?.turnId ?? "";
  }, ARRIVAL_LIMIT);
  return { running, id, turnId };
}

/** Every stored event of a conversation, once its last one is of this kind. */
async function eventsOnce(
  running: RunningCore,
  id: string,
  lastKind: ConversationEvent["kind"],
): Promise<ConversationEvent[]> {
  return vi.waitFor(async () => {
    const events = await running.app.get(ConversationStore).eventsAfter(id, 0, 1_000);
    expect(events.at(-1)?.kind).toBe(lastKind);
    return events;
  }, ARRIVAL_LIMIT);
}

/** The text of the answers, joined. */
function answerOf(events: ConversationEvent[]): string {
  let text = "";
  for (const event of events) {
    if (event.kind === "text") {
      text += event.text;
    }
  }
  return text;
}

/** Resolves once the agent has nothing left to send. */
async function everythingAcknowledged(): Promise<void> {
  await vi.waitFor(() => {
    expect(agent.keptCount).toBe(0);
  }, ARRIVAL_LIMIT);
}

describe(
  "a turn whose core restarts or whose connection is cut",
  { timeout: TEST_TIMEOUT_MS },
  () => {
    it("keeps every word once, whatever was stored when the core stopped", async () => {
      const { running, id, turnId } = await startTurn();
      // Joined in one stored event, which must cover both.
      agent.say(turnId, "on");
      agent.say(turnId, "e ");
      await everythingAcknowledged();
      // Received in the 100 ms that join the pieces: never written by this core.
      agent.say(turnId, "two ");
      agent.say(turnId, "three ");
      await running.close();
      agent.say(turnId, "four ");

      const next = await startNextCore();
      await agent.connect(next);
      agent.say(turnId, "five");
      agent.report(turnId, { kind: "completed" });
      const events = await eventsOnce(next, id, "turn_completed");
      expect(answerOf(events)).toBe("one two three four five");
      expect(events.filter(({ kind }) => kind === "turn_started")).toHaveLength(1);
      await everythingAcknowledged();
      expect(agent.starts()).toHaveLength(1);
    });

    it("stores once what was stored but not acknowledged when the connection was cut", async () => {
      const { running, id, turnId } = await startTurn();
      const store = running.app.get(ConversationStore);
      const append = store.append.bind(store);
      vi.spyOn(store, "append").mockImplementationOnce(async (...call) => {
        const stored = await append(...call);
        agent.cut();
        return stored;
      });
      const tool = { kind: "tool_started", toolUseId: "t1", name: "Bash", summary: "" } as const;
      agent.report(turnId, tool);
      await vi.waitFor(() => {
        expect(running.app.get<AgentRegistry>(AGENT_REGISTRY).find("demo")).toBeUndefined();
      }, ARRIVAL_LIMIT);
      await agent.connect(running);
      agent.report(turnId, { kind: "completed" });
      const events = await eventsOnce(running, id, "turn_completed");
      expect(events.map(({ kind }) => kind)).toEqual([
        "user_message",
        "turn_started",
        "tool_started",
        "turn_completed",
      ]);
    });

    it("ends the turn once when the core stops while it stores the final event", async () => {
      const { running, id, turnId } = await startTurn();
      agent.report(turnId, { kind: "completed" });
      await running.close();
      const next = await startNextCore();
      await agent.connect(next);
      await everythingAcknowledged();
      const events = await eventsOnce(next, id, "turn_completed");
      expect(events.filter(({ kind }) => kind === "turn_completed")).toHaveLength(1);
    });

    it("gives again, after a restart, a turn that never reached the agent", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      agent = new KeepingAgent();
      const running = await startNextCore();
      await agent.connect(running);
      agent.isDeaf = true;
      const { id } = await conversationsOf(running).create("demo", "One");
      await vi.waitFor(() => {
        expect(agent.starts()).toHaveLength(1);
      }, ARRIVAL_LIMIT);
      const next = await startNextCore();
      agent.isDeaf = false;
      await agent.connect(next);
      await vi.waitFor(() => {
        expect(agent.starts()).toHaveLength(2);
      }, ARRIVAL_LIMIT);
      const turnId = agent.starts()[1]?.turnId ?? "";
      agent.say(turnId, "Hello");
      agent.report(turnId, { kind: "completed" });
      expect(answerOf(await eventsOnce(next, id, "turn_completed"))).toBe("Hello");
    });

    it("starts the messages that waited, in their order", async () => {
      const { running, id, turnId } = await startTurn();
      await conversationsOf(running).addTurn(id, "Two");
      await conversationsOf(running).addTurn(id, "Three");
      const next = await startNextCore();
      await agent.connect(next);
      for (const text of ["One", "Two", "Three"]) {
        const start = await vi.waitFor(() => {
          const last = agent.starts().at(-1);
          expect(last?.text).toBe(text);
          return last;
        }, ARRIVAL_LIMIT);
        agent.report(start?.turnId ?? "", { kind: "completed" });
      }
      await everythingAcknowledged();
      expect(agent.starts()[0]?.turnId).toBe(turnId);
      const events = await eventsOnce(next, id, "turn_completed");
      expect(events.filter(({ kind }) => kind === "turn_completed")).toHaveLength(3);
    });

    it("lets the user answer the question that was open", async () => {
      const { id, turnId } = await startTurn();
      const questionId = randomUUID();
      agent.report(turnId, { kind: "question_asked", questionId, questions: [questionOf()] });
      await everythingAcknowledged();
      const next = await startNextCore();
      await vi.waitFor(async () => {
        expect(await conversationsOf(next).find(id)).toMatchObject({ state: "waiting" });
      }, ARRIVAL_LIMIT);
      const answer = { turnId, questionId, reply: { kind: "choices" as const, choices: [[0]] } };
      await expect(conversationsOf(next).answer(id, answer)).rejects.toMatchObject({
        reason: { code: "agent_offline" },
      });
      await agent.connect(next);
      const answered = conversationsOf(next).answer(id, answer);
      await vi.waitFor(() => {
        expect(agent.messages.at(-1)?.type).toBe("question_answer");
      }, ARRIVAL_LIMIT);
      agent.report(turnId, { kind: "question_closed", questionId, outcome: "answered" });
      await expect(answered).resolves.toBeUndefined();
    });

    it("tells the agent, once it is back, the stop that was asked during a cut and a restart", async () => {
      const { running, id, turnId } = await startTurn();
      agent.cut();
      await vi.waitFor(() => {
        expect(running.app.get<AgentRegistry>(AGENT_REGISTRY).find("demo")).toBeUndefined();
      }, ARRIVAL_LIMIT);
      await conversationsOf(running).stop(id, turnId);
      expect(agent.stops()).toEqual([]);
      const next = await startNextCore();
      await agent.connect(next);
      await vi.waitFor(() => {
        expect(agent.stops()).toEqual([turnId]);
      }, ARRIVAL_LIMIT);
      agent.report(turnId, { kind: "stopped" });
      await eventsOnce(next, id, "turn_stopped");
    });

    it("starts nothing after a stop accepted just before the core stops", async () => {
      const { running, id, turnId } = await startTurn();
      await conversationsOf(running).addTurn(id, "Two");
      const store = running.app.get(ConversationStore);
      const cancelWaiting = store.cancelWaiting.bind(store);
      vi.spyOn(store, "cancelWaiting").mockImplementationOnce(async (...call) => {
        await setTimeout(SLOW_WRITE_MS);
        return cancelWaiting(...call);
      });
      await conversationsOf(running).stop(id, turnId);
      const next = await startNextCore();
      await agent.connect(next);
      agent.report(turnId, { kind: "stopped" });
      const events = await eventsOnce(next, id, "turn_stopped");
      expect(events.slice(-2)).toMatchObject([
        { kind: "turn_cancelled", stopOf: turnId },
        { kind: "turn_stopped", turnId },
      ]);
      expect(agent.starts()).toHaveLength(1);
    });

    it("starts a message that waited once the repository is read and the models of Codex are known", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      host = await startGitHost();
      host.commit({
        ...BASE_PROFILE,
        "shepod.yaml": "version: 2\nagents: { demo: { profile: base } }\n",
      });
      const repository = { url: host.url, branch: "main" };
      agent = new KeepingAgent();
      const codex = { provider: "codex", model: "gpt-default" } as const;
      const running = await startNextCore(repository);
      await agent.connect(running, codex);
      agent.offer("gpt-chosen");
      const { id } = await vi.waitFor(
        () => conversationsOf(running).create("demo", "One", "gpt-chosen"),
        ARRIVAL_LIMIT,
      );
      await conversationsOf(running).addTurn(id, "Two", "gpt-chosen");
      await vi.waitFor(() => {
        expect(agent.starts()).toHaveLength(1);
      }, ARRIVAL_LIMIT);
      agent.cut();
      const next = await startNextCore(repository);
      await agent.connect(next, codex);
      agent.report(agent.starts()[0]?.turnId ?? "", { kind: "completed" });
      await everythingAcknowledged();
      // The models are not known yet: the message waits, and is not refused.
      const beforeModels = await eventsOnce(next, id, "turn_completed");
      expect(beforeModels.at(-1)?.kind).toBe("turn_completed");
      expect(agent.starts()).toHaveLength(1);
      agent.offer("gpt-chosen");
      await vi.waitFor(() => {
        expect(agent.starts().at(-1)).toMatchObject({ text: "Two", model: "gpt-chosen" });
      }, ARRIVAL_LIMIT);
    });

    it("fails the turn and the queue when the agent restarted too, and runs nothing again", async () => {
      const { running, id } = await startTurn();
      await conversationsOf(running).addTurn(id, "Two");
      agent.cut();
      agent = new KeepingAgent();
      agent.instanceId = randomUUID();
      await agent.connect(running);
      const events = await eventsOnce(running, id, "turn_failed");
      expect(events.slice(-2)).toMatchObject([
        { kind: "turn_failed", message: "The agent restarted, turn lost." },
        { kind: "turn_failed", message: "The agent restarted, turn lost." },
      ]);
      expect(agent.starts()).toEqual([]);
    });

    it("goes on with the turn of an agent that has the former contract", async () => {
      const { id, turnId } = await startTurn();
      const next = await startNextCore();
      await agent.connect(next, { protocolVersion: PROTOCOL_VERSION - 1 });
      agent.report(turnId, { kind: "completed" });
      const events = await eventsOnce(next, id, "turn_completed");
      expect(events.at(-1)).toMatchObject({ kind: "turn_completed", turnId });
    });
  },
);
