import { Injectable } from "@nestjs/common";
import { DataSource, type Repository } from "typeorm";

import {
  ConfigurationStore,
  type StoredConfiguration,
} from "../configuration/configuration-store.ts";
import { RepositoryConfigurationSchema } from "../configuration/repository-configuration.ts";
import { StoreUnavailableError } from "../conversations/conversation-store.ts";
import { CONFIGURATION_ID, ConfigurationEntity } from "./entities.ts";
import { errorCode } from "./error-code.ts";

/** Code of the calls made while the database is not connected. */
const NOT_CONNECTED_CODE = "not_connected";

/** The last version of the configuration in Postgres: one row, replaced as a whole. */
@Injectable()
export class TypeormConfigurationStore extends ConfigurationStore {
  readonly #dataSource: DataSource;

  /** A store on this data source, usable while it is connected. */
  constructor(dataSource: DataSource) {
    super();
    this.#dataSource = dataSource;
  }

  /** The version of this branch of this repository; undefined also when this core cannot read it any more. */
  load(url: string, branch: string): Promise<StoredConfiguration | undefined> {
    return this.#whenConnected(async (repository) => {
      let stored: StoredConfiguration | undefined;
      const row = await repository.findOneBy({ id: CONFIGURATION_ID, url, branch });
      const content = RepositoryConfigurationSchema.safeParse(row?.content);
      if (row !== null && content.success) {
        stored = {
          url,
          branch,
          readAt: row.readAt,
          failingSince: row.failingSince ?? undefined,
          configuration: content.data,
        };
      }
      return stored;
    });
  }

  /** Replaces the row. */
  save(configuration: StoredConfiguration): Promise<void> {
    return this.#whenConnected(async (repository) => {
      const { url, branch, readAt, failingSince, configuration: content } = configuration;
      await repository.save({
        id: CONFIGURATION_ID,
        url,
        branch,
        readAt,
        failingSince: failingSince ?? null,
        content,
      });
    });
  }

  /** Runs this work, or rejects with StoreUnavailableError: a code only, since an error quotes the query. */
  async #whenConnected<Result>(
    work: (repository: Repository<ConfigurationEntity>) => Promise<Result>,
  ): Promise<Result> {
    if (!this.#dataSource.isInitialized) {
      throw new StoreUnavailableError(NOT_CONNECTED_CODE, false);
    }
    let result: Result;
    try {
      result = await work(this.#dataSource.getRepository(ConfigurationEntity));
    } catch (error: unknown) {
      throw new StoreUnavailableError(errorCode(error), true);
    }
    return result;
  }
}
