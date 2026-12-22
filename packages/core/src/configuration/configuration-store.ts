import type { RepositoryConfiguration } from "./repository-configuration.ts";

/** The last version read in a repository, kept for the time when its host does not answer. */
export type StoredConfiguration = {
  url: string;
  branch: string;
  readAt: Date;
  /** When the checks started to fail; undefined when the last one worked. */
  failingSince: Date | undefined;
  configuration: RepositoryConfiguration;
};

/** Where the last version is kept. Every method rejects with StoreUnavailableError while it cannot be used. */
export abstract class ConfigurationStore {
  /** The version read on this branch of this repository; undefined when it comes from another. */
  abstract load(url: string, branch: string): Promise<StoredConfiguration | undefined>;

  /** Replaces the version, whatever repository it came from. */
  abstract save(configuration: StoredConfiguration): Promise<void>;
}
