import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseOptions } from "../../../../src/database/database-options.ts";
import { TypeormAttachmentStore } from "../../../../src/database/typeorm-attachment-store.ts";
import { TypeormConversationStore } from "../../../../src/database/typeorm-conversation-store.ts";
import { newConversation, startPostgres, turnAttachment } from "../../../helpers.ts";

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

describe("CreateAttachments.down", () => {
  it("drops the files and what the messages say of them, which up can start again", async () => {
    const attachment = turnAttachment();
    await new TypeormAttachmentStore(dataSource).create(attachment, Buffer.from("content"));
    const conversations = new TypeormConversationStore(dataSource);
    await conversations.open();
    // A NUL character, which Postgres refuses to read in a field.
    const input = newConversation({ text: "See\0 it", attachments: [attachment.id] });
    await conversations.create(input);
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await expect(dataSource.query("SELECT 1 FROM attachments")).rejects.toMatchObject({
      code: "42P01",
    });
    expect(await dataSource.query("SELECT content FROM events")).toEqual([
      { content: { kind: "user_message", text: "See\0 it" } },
    ]);
    await dataSource.runMigrations();
    expect(await dataSource.query("SELECT 1 FROM attachments")).toEqual([]);
  });
});
