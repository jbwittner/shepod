import type { MigrationInterface, QueryRunner } from "typeorm";

/** Creates the table of the deletions that the agents have to do, and lets a turn be deleted quickly. */
export class CreatePendingDeletions implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "CreatePendingDeletions1798588800000";

  /** Creates the table, without a foreign key: the conversations it names are gone. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE pending_deletions (
        conversation_id uuid CONSTRAINT pending_deletions_pkey PRIMARY KEY,
        agent text NOT NULL,
        requested_at timestamptz NOT NULL
      )
    `);
    // It has no index: Postgres would read every event for each turn that is deleted.
    await queryRunner.query("ALTER TABLE events DROP CONSTRAINT events_turn_id_fkey");
  }

  /** Puts the foreign key back, and drops the table: the agents keep what they had to delete. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE events ADD CONSTRAINT events_turn_id_fkey
        FOREIGN KEY (turn_id) REFERENCES turns (id)
    `);
    await queryRunner.query("DROP TABLE pending_deletions");
  }
}
