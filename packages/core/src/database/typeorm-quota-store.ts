import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";

import { QuotaStore, type StoredQuota } from "../agents/quota-store.ts";
import { StoreUnavailableError } from "../conversations/conversation-store.ts";
import { QuotaEntity } from "./entities.ts";
import { errorCode } from "./error-code.ts";

/** Code of the calls made while the database is not connected. */
const NOT_CONNECTED_CODE = "not_connected";

/** The last readings of the quotas in Postgres: one row for each window of each agent. */
@Injectable()
export class TypeormQuotaStore extends QuotaStore {
  readonly #dataSource: DataSource;

  /** A store on this data source, usable while it is connected. */
  constructor(dataSource: DataSource) {
    super();
    this.#dataSource = dataSource;
  }

  /** Every row, sorted by agent, then by length of the window. */
  load(): Promise<StoredQuota[]> {
    return this.#whenConnected(async (manager) => {
      const rows = await manager.find(QuotaEntity, { order: { agent: "ASC", minutes: "ASC" } });
      return rows.map(({ agent, provider, account, minutes, usedPercent, resetsAt, readAt }) => ({
        agent,
        provider,
        account,
        minutes,
        usedPercent,
        resetsAt: resetsAt ?? undefined,
        readAt,
      }));
    });
  }

  /** Replaces these rows, and deletes those of a former account, in one transaction. */
  save(agent: string, quotas: StoredQuota[]): Promise<void> {
    return this.#whenConnected(async (manager) => {
      for (const { provider, account } of quotas) {
        await manager
          .createQueryBuilder()
          .delete()
          .from(QuotaEntity)
          .where("agent = :agent AND (provider <> :provider OR account <> :account)", {
            agent,
            provider,
            account,
          })
          .execute();
      }
      const rows = quotas.map((quota) => ({ ...quota, resetsAt: quota.resetsAt ?? null }));
      await manager.upsert(QuotaEntity, rows, ["agent", "minutes"]);
    });
  }

  /** Runs this work in a transaction, or rejects with a code only, since an error quotes the query. */
  async #whenConnected<Result>(work: (manager: EntityManager) => Promise<Result>): Promise<Result> {
    if (!this.#dataSource.isInitialized) {
      throw new StoreUnavailableError(NOT_CONNECTED_CODE, false);
    }
    let result: Result;
    try {
      result = await this.#dataSource.transaction(work);
    } catch (error: unknown) {
      throw new StoreUnavailableError(errorCode(error), true);
    }
    return result;
  }
}
