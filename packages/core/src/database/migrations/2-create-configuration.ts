import type { MigrationInterface, QueryRunner } from "typeorm";

/** Creates the table that keeps the last version read in the configuration repository. */
export class CreateConfiguration implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "CreateConfiguration1797897600000";

  /** Creates the table, which holds one row at most. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE configuration (
        id integer CONSTRAINT configuration_pkey PRIMARY KEY
          CONSTRAINT configuration_single_row_check CHECK (id = 1),
        repository_url text NOT NULL,
        repository_branch text NOT NULL,
        read_at timestamptz NOT NULL,
        failing_since timestamptz,
        content json NOT NULL
      )
    `);
  }

  /** Drops the table: the next check reads the repository again. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE configuration");
  }
}
