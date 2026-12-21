import { type DynamicModule, Module } from "@nestjs/common";
import { TerminusModule } from "@nestjs/terminus";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DATABASE_RETRY_DELAY, DatabaseConnector } from "./database-connector.ts";
import { DatabaseHealth } from "./database-health.ts";
import { DATABASE_CHECK_TIMEOUT_MS, TerminusDatabaseHealth } from "./terminus-database-health.ts";

/** What the database module is built from. */
export type DatabaseModuleOptions = {
  /** The Postgres URL, password included, read from the database_url secret. */
  url: string;
  /** Delay between two connection attempts, in milliseconds. */
  retryDelayMs: number;
};

/** Postgres through TypeORM, connected in the background, and its health for /readyz. */
@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: Nest builds a dynamic module from a static method of its class.
export class DatabaseModule {
  /** The module for this URL; it exports DatabaseHealth. */
  static register(options: DatabaseModuleOptions): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [
        TypeOrmModule.forRoot({
          type: "postgres",
          url: options.url,
          // No tables yet; schema changes will come from migrations, never from synchronize.
          synchronize: false,
          entities: [],
          // DatabaseConnector connects in the background, so that startup never waits for Postgres.
          manualInitialization: true,
          // A connection attempt that hangs fails in time, so that retries and shutdown go on.
          extra: { connectionTimeoutMillis: DATABASE_CHECK_TIMEOUT_MS },
        }),
        TerminusModule,
      ],
      providers: [
        { provide: DATABASE_RETRY_DELAY, useValue: options.retryDelayMs },
        DatabaseConnector,
        { provide: DatabaseHealth, useClass: TerminusDatabaseHealth },
      ],
      exports: [DatabaseHealth],
    };
  }
}
