import { randomUUID } from "node:crypto";

import type { AgentEvent, ConversationEvent } from "@jbwittner/shepod-common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import {
  commandEnd,
  commandStart,
  newConversation,
  type RunningStore,
  startStore,
  unconnectedStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

/** Stores these events of the first turn of a new conversation: gives its id, and the events. */
async function storeEvents(
  events: AgentEvent[],
): Promise<{ id: string; stored: ConversationEvent[] }> {
  const input = newConversation();
  await running.store.create(input);
  await running.store.startNextTurn(input.id);
  for (const event of events) {
    await running.store.append(input.id, input.turnId, event);
  }
  // Without the message and the start of the turn.
  const stored = await running.store.eventsAfter(input.id, 2, 100);
  return { id: input.id, stored };
}

describe("TypeormConversationStore.commandDetails", () => {
  it("gives each command with its own end, whatever came between them", async () => {
    const { id } = await storeEvents([
      commandStart("one", "echo 1"),
      commandStart("two", "echo 2"),
      commandEnd("two", "2"),
      commandEnd("one", "1"),
    ]);
    expect(await running.store.commandDetails(id, 3)).toEqual({
      command: { start: "echo 1", omitted: 0, end: "" },
      output: { start: "1", omitted: 0, end: "" },
      exitCode: 0,
    });
    expect(await running.store.commandDetails(id, 4)).toMatchObject({
      command: { start: "echo 2" },
      output: { start: "2" },
    });
  });

  it("gives an output that holds a NUL or the wildcards of a search, whatever the tool's id", async () => {
    for (const toolUseId of ["a%b", "a_b", 'a\\"b', "é\n"]) {
      const { id } = await storeEvents([
        commandStart(toolUseId, "printf"),
        commandEnd("axb", "wrong"),
        commandEnd(toolUseId, "\u0000 100%"),
      ]);
      const details = await running.store.commandDetails(id, 3);
      expect(details?.output?.start).toBe("\u0000 100%");
    }
  });

  it("gives the command alone while it runs, and nothing of the next turn", async () => {
    const { id } = await storeEvents([commandStart("one", "sleep 9"), { kind: "stopped" }]);
    const turnId = randomUUID();
    await running.store.addTurn(id, turnId, "Again");
    await running.store.startNextTurn(id);
    await running.store.append(id, turnId, commandEnd("one", "of another turn"));
    expect(await running.store.commandDetails(id, 3)).toEqual({
      command: { start: "sleep 9", omitted: 0, end: "" },
    });
  });

  it("gives a command of a sub-agent as any other", async () => {
    const step = { parentToolUseId: "a1" };
    const { id, stored } = await storeEvents([
      { ...commandStart("one", "echo 1"), ...step },
      { ...commandEnd("one", "1"), ...step },
    ]);
    expect(stored).toMatchObject([step, step]);
    expect(await running.store.commandDetails(id, 3)).toMatchObject({
      command: { start: "echo 1" },
      output: { start: "1" },
    });
  });

  it("gives an empty object for a command stored without details", async () => {
    const { id } = await storeEvents([
      { kind: "tool_started", toolUseId: "one", name: "Bash", summary: "ls" },
      { kind: "tool_finished", toolUseId: "one", isError: false },
    ]);
    expect(await running.store.commandDetails(id, 3)).toStrictEqual({});
  });

  it("gives undefined for an event that starts no tool, or that does not exist", async () => {
    const { id } = await storeEvents([commandStart("one", "ls"), commandEnd("one", "a")]);
    for (const number of [1, 4, 5]) {
      expect(await running.store.commandDetails(id, number)).toBeUndefined();
    }
    expect(await running.store.commandDetails(randomUUID(), 3)).toBeUndefined();
  });

  it("keeps the details out of the events, both when stored and when read again", async () => {
    const { id, stored } = await storeEvents([commandStart("one", "ls"), commandEnd("one", "a")]);
    expect(JSON.stringify(stored)).not.toContain("details");
    const turnId = randomUUID();
    await running.store.append(id, stored[0]?.turnId ?? "", { kind: "completed" });
    await running.store.addTurn(id, turnId, "Again");
    await running.store.startNextTurn(id);
    const appended = await running.store.append(id, turnId, commandStart("two", "ls"));
    expect(appended).toMatchObject({ kind: "tool_started", toolUseId: "two" });
    expect(appended).not.toHaveProperty("details");
  });

  it("reads a whole page of the longest outputs well within the time of a call", async () => {
    const longest = "\u4E2D".repeat(16_000);
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const events = Array.from({ length: 500 }, (_, index) => {
      const kept = { start: longest, omitted: 9, end: longest };
      const event = commandEnd(`t${index}`, "");
      return { ...event, details: { output: kept } };
    });
    for (const event of events) {
      await running.store.append(input.id, input.turnId, event);
    }
    const start = performance.now();
    expect(await running.store.eventsAfter(input.id, 2, 500)).toHaveLength(500);
    expect(performance.now() - start).toBeLessThan(2_500);
  }, 60_000);

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().commandDetails(randomUUID(), 3)).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
