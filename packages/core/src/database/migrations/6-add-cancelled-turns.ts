import type { MigrationInterface, QueryRunner } from "typeorm";

/** Accepts the turns that were cancelled before they started. */
export class AddCancelledTurns implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "AddCancelledTurns1798416000000";

  /** Adds the state to those that a turn may have. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE turns DROP CONSTRAINT turns_state_check");
    await queryRunner.query(`
      ALTER TABLE turns ADD CONSTRAINT turns_state_check
        CHECK (state IN ('queued', 'running', 'completed', 'stopped', 'failed', 'cancelled'))
    `);
  }

  /** Removes the state: the cancelled turns become stopped ones, which the older core can read. */
  async down(queryRunner: QueryRunner): Promise<void> {
    // On the text: Postgres refuses to read a field of an event that holds a NUL character.
    await queryRunner.query(`
      UPDATE events SET content = '{"kind":"turn_stopped"}'
      FROM turns
      WHERE turns.state = 'cancelled'
        AND events.conversation_id = turns.conversation_id
        AND events.turn_id = turns.id
        AND starts_with(events.content::text, '{"kind":"turn_cancelled"')
    `);
    await queryRunner.query("UPDATE turns SET state = 'stopped' WHERE state = 'cancelled'");
    await queryRunner.query("ALTER TABLE turns DROP CONSTRAINT turns_state_check");
    await queryRunner.query(`
      ALTER TABLE turns ADD CONSTRAINT turns_state_check
        CHECK (state IN ('queued', 'running', 'completed', 'stopped', 'failed'))
    `);
  }
}
