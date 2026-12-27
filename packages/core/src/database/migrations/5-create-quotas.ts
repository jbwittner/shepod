import type { MigrationInterface, QueryRunner } from "typeorm";

/** Creates the table that keeps the last reading of the quotas of each agent. */
export class CreateQuotas implements MigrationInterface {
  /** TypeORM orders the migrations by the timestamp that ends their name. */
  readonly name = "CreateQuotas1798329600000";

  /** Creates the table: one row for each window of each agent. */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE quotas (
        agent text NOT NULL,
        window_minutes integer NOT NULL,
        provider text NOT NULL,
        account text NOT NULL,
        used_percent double precision NOT NULL,
        resets_at timestamptz,
        read_at timestamptz NOT NULL,
        CONSTRAINT quotas_pkey PRIMARY KEY (agent, window_minutes)
      )
    `);
  }

  /** Drops the table: the agents give their quotas again. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE quotas");
  }
}
