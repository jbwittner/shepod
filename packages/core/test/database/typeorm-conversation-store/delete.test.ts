import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { TypeormAttachmentStore } from "../../../src/database/typeorm-attachment-store.ts";
import {
  newConversation,
  type RunningStore,
  startStore,
  turnAttachment,
  unconnectedStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** More events than the store deletes at once. */
const MANY_EVENTS = 2_500;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

/** How many rows of each table are about this conversation. */
async function rowsOf(id: string): Promise<number[]> {
  const counts: number[] = [];
  for (const [table, column] of [
    ["conversations", "id"],
    ["turns", "conversation_id"],
    ["events", "conversation_id"],
    ["pending_deletions", "conversation_id"],
  ]) {
    const query = `SELECT count(*)::integer AS count FROM ${table} WHERE ${column} = $1`;
    const rows: { count: number }[] = await running.dataSource.query(query, [id]);
    counts.push(rows[0]?.count ?? 0);
  }
  return counts;
}

describe("TypeormConversationStore.delete", () => {
  it("deletes everything of one conversation, and keeps what its agent has to delete", async () => {
    const { store } = running;
    const input = newConversation();
    const other = newConversation();
    for (const each of [input, other]) {
      await store.create(each);
      await store.startNextTurn(each.id);
      await store.addTurn(each.id, randomUUID(), "And then?");
    }
    expect(await store.delete(input.id)).toBe(input.agent);
    expect(await rowsOf(input.id)).toEqual([0, 0, 0, 1]);
    expect(await rowsOf(other.id)).toEqual([1, 2, 3, 0]);
    expect(await store.find(input.id)).toBeUndefined();
  });

  it("deletes the files of its messages, and those of no other message", async () => {
    const { store, dataSource } = running;
    const files = new TypeormAttachmentStore(dataSource);
    const ofMessage = turnAttachment();
    const ofNextOne = turnAttachment();
    const ofOther = turnAttachment();
    const unsent = turnAttachment();
    const input = newConversation();
    for (const file of [ofMessage, ofNextOne, ofOther, unsent]) {
      await files.create(file, Buffer.from("content"));
    }
    await store.create({ ...input, attachments: [ofMessage.id] });
    await store.addTurn(input.id, randomUUID(), "And this?", undefined, [ofNextOne.id]);
    await store.create(newConversation({ attachments: [ofOther.id] }));
    expect(await store.delete(input.id)).toBe(input.agent);
    expect(await files.find(ofMessage.id)).toBeUndefined();
    expect(await files.find(ofNextOne.id)).toBeUndefined();
    expect(await files.find(ofOther.id)).toEqual(ofOther);
    expect(await files.find(unsent.id)).toEqual(unsent);
  });

  it("deletes a long conversation", async () => {
    const { store, dataSource } = running;
    const input = newConversation();
    await store.create(input);
    await dataSource.query(
      `INSERT INTO events (conversation_id, number, turn_id, at, content)
       SELECT $1, number, $2, now(), '{"kind":"text_delta","text":"a"}'
       FROM generate_series(2, $3::integer) AS number`,
      [input.id, input.turnId, MANY_EVENTS],
    );
    await dataSource.query("UPDATE conversations SET last_event_number = $2 WHERE id = $1", [
      input.id,
      MANY_EVENTS,
    ]);
    expect(await store.delete(input.id)).toBe(input.agent);
    expect(await rowsOf(input.id)).toEqual([0, 0, 0, 1]);
  });

  it("gives nothing, and asks nothing of an agent, for a conversation that does not exist", async () => {
    const id = randomUUID();
    expect(await running.store.delete(id)).toBeUndefined();
    expect(await rowsOf(id)).toEqual([0, 0, 0, 0]);
  });

  it("deletes once when it is asked twice at the same time", async () => {
    const { store } = running;
    const input = newConversation();
    await store.create(input);
    const agents = await Promise.all([store.delete(input.id), store.delete(input.id)]);
    expect(agents.sort()).toEqual([input.agent, undefined]);
  });

  it("leaves nothing to write to a conversation that is gone", async () => {
    const { store } = running;
    const input = newConversation();
    await store.create(input);
    await store.startNextTurn(input.id);
    await store.delete(input.id);
    expect(await store.append(input.id, input.turnId, { kind: "completed" }, 1)).toBeUndefined();
    expect(await store.nextQueuedTurn(input.id)).toBeUndefined();
    await store.requestStop(input.id, input.turnId);
    expect(await store.failUnfinished("Lost.", input.id)).toEqual([]);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().delete(randomUUID())).rejects.toThrow(StoreUnavailableError);
  });
});
