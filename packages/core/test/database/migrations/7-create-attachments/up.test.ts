import { randomUUID } from "node:crypto";

import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseOptions } from "../../../../src/database/database-options.ts";
import { startPostgres } from "../../../helpers.ts";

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

/** Adds a file, sent in this conversation or in none. */
async function insert(id: string, conversationId: string | null): Promise<void> {
  await dataSource.query(
    `INSERT INTO attachments
       (id, conversation_id, name, media_type, size, digest, created_at, content)
     VALUES ($1, $2, 'a.log', 'application/octet-stream', 2, 'd', now(), $3)`,
    [id, conversationId, Buffer.from([0, 255])],
  );
}

describe("CreateAttachments.up", () => {
  it("keeps the bytes of a file, that a message has or not yet", async () => {
    const id = randomUUID();
    await insert(id, null);
    await expect(insert(id, null)).rejects.toMatchObject({ code: "23505" });
    await expect(insert(randomUUID(), randomUUID())).rejects.toMatchObject({ code: "23503" });
    expect(
      await dataSource.query("SELECT conversation_id, width, height, content FROM attachments"),
    ).toEqual([
      { conversation_id: null, width: null, height: null, content: Buffer.from([0, 255]) },
    ]);
  });
});
