import type { MigrationInterface, QueryRunner } from "typeorm";

/** Adds what a turn needs to go on after a cut: its last event stored, its stop, whom it was given to and when. */
export class AddTurnResumption implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "AddTurnResumption1798243200000";

  /** Adds the columns; an older core, which does not know them, still writes its turns. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "ALTER TABLE turns ADD COLUMN last_sequence integer NOT NULL DEFAULT 0",
    );
    await queryRunner.query(
      "ALTER TABLE turns ADD COLUMN stop_requested boolean NOT NULL DEFAULT false",
    );
    await queryRunner.query("ALTER TABLE turns ADD COLUMN instance_id uuid");
    await queryRunner.query("ALTER TABLE turns ADD COLUMN started_at timestamptz");
  }

  /** Drops the columns: no turn can go on after a cut any more. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE turns DROP COLUMN started_at");
    await queryRunner.query("ALTER TABLE turns DROP COLUMN instance_id");
    await queryRunner.query("ALTER TABLE turns DROP COLUMN stop_requested");
    await queryRunner.query("ALTER TABLE turns DROP COLUMN last_sequence");
  }
}
