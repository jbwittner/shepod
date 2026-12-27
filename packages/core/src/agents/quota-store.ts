import type { AgentProviderValue } from "@jbwittner/shepod-common";

/** The last reading of one window of a quota, as an agent gave it. */
export type StoredQuota = {
  agent: string;
  provider: AgentProviderValue;
  /** The fingerprint of the account: it never goes to a log, an error or the front end. */
  account: string;
  minutes: number;
  usedPercent: number;
  resetsAt: Date | undefined;
  /** When the core received it. */
  readAt: Date;
};

/** The readings of the quotas. Both methods reject with StoreUnavailableError while they cannot be used. */
export abstract class QuotaStore {
  /** Every reading kept, of every agent. */
  abstract load(): Promise<StoredQuota[]>;

  /** Replaces these windows of the agent, and drops its readings of another provider or account. */
  abstract save(agent: string, quotas: StoredQuota[]): Promise<void>;
}
