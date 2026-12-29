import type { MigrationInterface, QueryRunner } from "typeorm";

/** An event whose content names files. */
type EventRow = { conversation_id: string; number: number; content: { attachments?: unknown } };

/** Creates the table of the files attached to the messages. */
export class CreateAttachments implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "CreateAttachments1798502400000";

  /** Creates the table; a file has no conversation until a message names it. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE attachments (
        id uuid NOT NULL,
        conversation_id uuid,
        name text NOT NULL,
        media_type text NOT NULL,
        size integer NOT NULL,
        width integer,
        height integer,
        digest text NOT NULL,
        created_at timestamptz NOT NULL,
        content bytea NOT NULL,
        CONSTRAINT attachments_pkey PRIMARY KEY (id),
        CONSTRAINT attachments_conversation_id_fkey
          FOREIGN KEY (conversation_id) REFERENCES conversations (id)
      )
    `);
    await queryRunner.query(
      "CREATE INDEX attachments_conversation ON attachments (conversation_id)",
    );
  }

  /** Drops the files, and what the messages say of them: the older core refuses a field it does not know. */
  async down(queryRunner: QueryRunner): Promise<void> {
    // Changed here: Postgres refuses to read a field of an event that holds a NUL character.
    const events = (await queryRunner.query(`
      SELECT conversation_id, number, content FROM events
      WHERE starts_with(content::text, '{"kind":"user_message"')
        AND conversation_id IN (SELECT conversation_id FROM attachments)
    `)) as EventRow[];
    for (const { conversation_id: conversationId, number, content } of events) {
      delete content.attachments;
      await queryRunner.query(
        "UPDATE events SET content = $1 WHERE conversation_id = $2 AND number = $3",
        [JSON.stringify(content), conversationId, number],
      );
    }
    await queryRunner.query("DROP TABLE attachments");
  }
}
