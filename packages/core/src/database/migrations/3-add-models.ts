import type { MigrationInterface, QueryRunner } from "typeorm";

/** Adds the model the user chose: for each message, and for the conversation's next one. */
export class AddModels implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "AddModels1797940800000";

  /** Adds both columns, empty: what is stored follows the agent's default model. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE conversations ADD COLUMN model text");
    await queryRunner.query("ALTER TABLE turns ADD COLUMN model text");
  }

  /** Drops both columns: every conversation follows its agent's default model again. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE turns DROP COLUMN model");
    await queryRunner.query("ALTER TABLE conversations DROP COLUMN model");
  }
}
