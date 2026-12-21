import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { newConversation, type RunningStore, startStore, unconnectedStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.append", () => {
  it("numbers 20 concurrent events 1, 2, 3… without gaps", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const appended = Array.from({ length: 20 }, (_, i) =>
      running.store.append(input.id, input.turnId, { kind: "text_delta", text: `${i}` }),
    );
    const returned = (await Promise.all(appended)).map((event) => event?.number ?? 0);
    const everyNumber = Array.from({ length: 22 }, (_, i) => i + 1);
    expect(returned.sort((a, b) => a - b)).toEqual(everyNumber.slice(2));
    const stored = await running.store.eventsAfter(input.id, 0, 100);
    expect(stored.map((event) => event.number)).toEqual(everyNumber);
  });

  it("ends the turn with a final event, then takes nothing more for it", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const final = await running.store.append(input.id, input.turnId, { kind: "completed" });
    expect(final).toMatchObject({ number: 3, kind: "turn_completed" });
    const late = { kind: "text_delta", text: "late" } as const;
    expect(await running.store.append(input.id, input.turnId, late)).toBeUndefined();
    expect(await running.store.append(input.id, input.turnId, { kind: "stopped" })).toBeUndefined();
    expect(await running.store.lastEventNumber(input.id)).toBe(3);
  });

  it("keeps a single final event of two that arrive at once", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const finals = await Promise.all([
      running.store.append(input.id, input.turnId, { kind: "completed" }),
      running.store.append(input.id, input.turnId, { kind: "stopped" }),
    ]);
    expect(finals.filter((event) => event !== undefined)).toHaveLength(1);
    expect(await running.store.lastEventNumber(input.id)).toBe(3);
  });

  it("gives undefined for a turn that waits, is unknown or belongs to another conversation", async () => {
    const input = newConversation();
    const other = newConversation();
    await running.store.create(input);
    await running.store.create(other);
    await running.store.startNextTurn(other.id);
    const event = { kind: "context_lost" } as const;
    expect(await running.store.append(input.id, input.turnId, event)).toBeUndefined();
    expect(await running.store.append(input.id, randomUUID(), event)).toBeUndefined();
    expect(await running.store.append(input.id, other.turnId, event)).toBeUndefined();
    expect(await running.store.append(randomUUID(), other.turnId, event)).toBeUndefined();
    expect(await running.store.lastEventNumber(input.id)).toBe(1);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(
      unconnectedStore().append(randomUUID(), randomUUID(), { kind: "completed" }),
    ).rejects.toThrow(StoreUnavailableError);
  });
});
