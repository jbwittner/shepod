import type { MigrationInterface, QueryRunner } from "typeorm";

/** Adds what a turn needs to go on after a cut: the last event stored, and the stop that was asked. */
export class AddTurnResumption implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "AddTurnResumption1798243200000";

  /** Adds both columns; an older core, which does not know them, still writes its turns. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "ALTER TABLE turns ADD COLUMN last_sequence integer NOT NULL DEFAULT 0",
    );
    await queryRunner.query(
      "ALTER TABLE turns ADD COLUMN stop_requested boolean NOT NULL DEFAULT false",
    );
  }

  /** Drops both columns: no turn can go on after a cut any more. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE turns DROP COLUMN stop_requested");
    await queryRunner.query("ALTER TABLE turns DROP COLUMN last_sequence");
  }
}
