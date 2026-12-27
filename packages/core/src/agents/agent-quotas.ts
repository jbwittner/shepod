import {
  type AccountQuota,
  type AgentProviderValue,
  log,
  type QuotaUpdate,
} from "@jbwittner/shepod-common";

import { errorCode } from "../database/error-code.ts";
import type { QuotaStore, StoredQuota } from "./quota-store.ts";
import type { AgentConnection, AgentRegistry } from "./registry.ts";

/** Past this age, a reading says nothing any more: the longest window has started again since. */
const READING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The quotas that the agents give: kept in the store, and grouped by account for the front end. */
export class AgentQuotas {
  readonly #registry: AgentRegistry;
  readonly #store: QuotaStore;
  /** The last write of each agent, which the next one waits for. */
  readonly #writes = new Map<string, Promise<void>>();

  /** The quotas of the agents of this registry, kept in this store. */
  constructor(registry: AgentRegistry, store: QuotaStore) {
    this.#registry = registry;
    this.#store = store;
  }

  /**
   * Dates and stores a reading, after those that the agent gave before; ignored without a provider.
   * A failure is logged by its code, and the reading is lost. Never rejects.
   */
  async receive(agent: string, connection: AgentConnection, update: QuotaUpdate): Promise<void> {
    const { provider } = connection;
    if (provider !== undefined) {
      const readAt = new Date();
      // By length: the store keeps one reading of each.
      const quotas = new Map<number, StoredQuota>();
      for (const { minutes, usedPercent, resetsAt } of update.windows) {
        let reset: Date | undefined;
        if (resetsAt !== undefined) {
          reset = new Date(resetsAt);
        }
        const { account } = update;
        quotas.set(minutes, {
          agent,
          provider,
          account,
          minutes,
          usedPercent,
          resetsAt: reset,
          readAt,
        });
      }
      const former = this.#writes.get(agent) ?? Promise.resolve();
      const write = former.then(() => this.#save(agent, [...quotas.values()]));
      this.#writes.set(agent, write);
      await write;
    }
  }

  /**
   * The quotas of each account, with the most recent reading of each window, whichever agent gave it.
   * Leaves out the agents removed or whose provider changed, and the old readings. Rejects without the store.
   */
  async list(): Promise<AccountQuota[]> {
    const knownAgents = new Set(this.#registry.knownAgents());
    const oldest = Date.now() - READING_MAX_AGE_MS;
    const accounts = new Map<string, { provider: AgentProviderValue; readings: StoredQuota[] }>();
    for (const quota of await this.#store.load()) {
      const announced = this.#registry.providerOf(quota.agent);
      const isOfFormerProvider = announced !== undefined && announced !== quota.provider;
      const isRecent = quota.readAt.getTime() >= oldest;
      if (knownAgents.has(quota.agent) && !isOfFormerProvider && isRecent) {
        const key = `${quota.provider} ${quota.account}`;
        const account = accounts.get(key) ?? { provider: quota.provider, readings: [] };
        account.readings.push(quota);
        accounts.set(key, account);
      }
    }
    const list: AccountQuota[] = [];
    for (const { provider, readings } of accounts.values()) {
      list.push(describeAccount(provider, readings));
    }
    return list.sort(compareAccounts);
  }

  /** Stores these readings, or logs why they cannot be. */
  async #save(agent: string, quotas: StoredQuota[]): Promise<void> {
    try {
      await this.#store.save(agent, quotas);
    } catch (error: unknown) {
      log("warn", "quotas not stored", { agent, code: errorCode(error) });
    }
  }
}

/** What the front end shows of the readings of one account. */
function describeAccount(provider: AgentProviderValue, readings: StoredQuota[]): AccountQuota {
  const latest = new Map<number, StoredQuota>();
  for (const reading of readings) {
    const former = latest.get(reading.minutes);
    if (former === undefined || former.readAt < reading.readAt) {
      latest.set(reading.minutes, reading);
    }
  }
  const windows: AccountQuota["windows"] = [];
  for (const { minutes, usedPercent, resetsAt, readAt } of latest.values()) {
    const window: AccountQuota["windows"][number] = {
      minutes,
      usedPercent,
      readAt: readAt.toISOString(),
    };
    if (resetsAt !== undefined) {
      window.resetsAt = resetsAt.toISOString();
    }
    windows.push(window);
  }
  windows.sort((left, right) => left.minutes - right.minutes);
  const agents = [...new Set(readings.map(({ agent }) => agent))].sort();
  return { provider, agents, windows };
}

/** Sorts the accounts by provider, then by their first agent. */
function compareAccounts(left: AccountQuota, right: AccountQuota): number {
  const [leftAgent = ""] = left.agents;
  const [rightAgent = ""] = right.agents;
  let order = left.provider.localeCompare(right.provider);
  if (order === 0) {
    order = leftAgent.localeCompare(rightAgent);
  }
  return order;
}
