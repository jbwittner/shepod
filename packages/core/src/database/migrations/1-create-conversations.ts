import type { MigrationInterface, QueryRunner } from "typeorm";

/** Creates the tables of the conversations, of their turns and of their numbered events. */
export class CreateConversations implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "CreateConversations1797811200000";

  /** Creates the tables; an index allows one running turn per conversation. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE conversations (
        id uuid CONSTRAINT conversations_pkey PRIMARY KEY,
        agent text NOT NULL,
        title text NOT NULL,
        last_event_number integer NOT NULL,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE TABLE turns (
        id uuid CONSTRAINT turns_pkey PRIMARY KEY,
        conversation_id uuid NOT NULL
          CONSTRAINT turns_conversation_id_fkey REFERENCES conversations (id),
        message_number integer NOT NULL,
        state text NOT NULL CONSTRAINT turns_state_check
          CHECK (state IN ('queued', 'running', 'completed', 'stopped', 'failed'))
      )
    `);
    await queryRunner.query(
      "CREATE UNIQUE INDEX turns_message_key ON turns (conversation_id, message_number)",
    );
    await queryRunner.query(
      "CREATE UNIQUE INDEX turns_one_running ON turns (conversation_id) WHERE state = 'running'",
    );
    await queryRunner.query(`
      CREATE TABLE events (
        conversation_id uuid NOT NULL
          CONSTRAINT events_conversation_id_fkey REFERENCES conversations (id),
        number integer NOT NULL,
        turn_id uuid NOT NULL CONSTRAINT events_turn_id_fkey REFERENCES turns (id),
        at timestamptz NOT NULL,
        content json NOT NULL,
        CONSTRAINT events_pkey PRIMARY KEY (conversation_id, number)
      )
    `);
  }

  /** Drops the tables, with everything they hold. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE events");
    await queryRunner.query("DROP TABLE turns");
    await queryRunner.query("DROP TABLE conversations");
  }
}
