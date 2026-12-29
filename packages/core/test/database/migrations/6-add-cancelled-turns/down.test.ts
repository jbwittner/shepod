import { randomUUID } from "node:crypto";

import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseOptions } from "../../../../src/database/database-options.ts";
import { TypeormConversationStore } from "../../../../src/database/typeorm-conversation-store.ts";
import { newConversation, startPostgres } from "../../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let postgres: Awaited<ReturnType<typeof startPostgres>>;
let dataSource: DataSource;

beforeAll(async () => {
  postgres = await startPostgres();
  dataSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
  await dataSource.initialize();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await dataSource.destroy();
  await postgres.stop();
});

describe("AddCancelledTurns.down", () => {
  it("turns the cancelled turns into stopped ones, and touches no other", async () => {
    const store = new TypeormConversationStore(dataSource);
    await store.open();
    const input = { ...newConversation(), text: 'a \0 character, {"kind":"turn_cancelled"}' };
    const { id, turnId } = input;
    const waitingId = randomUUID();
    const byStopId = randomUUID();
    await store.create(input);
    await store.addTurn(id, waitingId, "Two");
    await store.addTurn(id, byStopId, "Three");
    await store.startNextTurn(id);
    await store.requeue(id, turnId);
    await store.cancelQueued(id, turnId);
    const byStop = await store.cancelQueued(id, byStopId);
    await dataSource.query("UPDATE events SET content = $1 WHERE turn_id = $2 AND number = $3", [
      JSON.stringify({ kind: "turn_cancelled", stopOf: turnId }),
      byStopId,
      byStop?.number,
    ]);
    const before = await contentsOf(id);
    expect(before).toHaveLength(6);

    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();

    const statesQuery = "SELECT id, state FROM turns ORDER BY message_number";
    expect(await dataSource.query(statesQuery)).toEqual([
      { id: turnId, state: "stopped" },
      { id: waitingId, state: "queued" },
      { id: byStopId, state: "stopped" },
    ]);
    expect(await contentsOf(id)).toEqual([
      ...before.slice(0, 4),
      { content: '{"kind":"turn_stopped"}' },
      { content: '{"kind":"turn_stopped"}' },
    ]);
    const cancel = dataSource.query("UPDATE turns SET state = 'cancelled' WHERE id = $1", [turnId]);
    await expect(cancel).rejects.toMatchObject({ code: "23514" });
    await dataSource.runMigrations();
    expect(await store.cancelQueued(id, waitingId)).toMatchObject({ kind: "turn_cancelled" });
  });
});

/** The contents of the events of this conversation, as they are written, in order. */
async function contentsOf(id: string): Promise<{ content: string }[]> {
  const rows: { content: string }[] = await dataSource.query(
    "SELECT content::text AS content FROM events WHERE conversation_id = $1 ORDER BY number",
    [id],
  );
  return rows;
}
