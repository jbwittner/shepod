import { CorePath, type QuotaList } from "@jbwittner/shepod-common";
import { Controller, Get, UseFilters } from "@nestjs/common";

import { AgentQuotas } from "../agents/agent-quotas.ts";
import { StoreUnavailableFilter } from "./store-unavailable.filter.ts";

/** The quotas of the subscriptions, for the front end. */
@Controller()
@UseFilters(StoreUnavailableFilter)
export class QuotasController {
  readonly #quotas: AgentQuotas;

  /** A controller reading these quotas. */
  constructor(quotas: AgentQuotas) {
    this.#quotas = quotas;
  }

  /** The quotas of each account, as last read by its agents; 503 while the database cannot be used. */
  @Get(CorePath.quotas)
  async list(): Promise<QuotaList> {
    return { quotas: await this.#quotas.list() };
  }
}
