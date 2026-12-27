import type { ServerResponse } from "node:http";

import { log } from "@jbwittner/shepod-common";
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  ServiceUnavailableException,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";

import { StoreUnavailableError } from "../conversations/conversation-store.ts";

/** Answers 503 while the store of the conversations or of the quotas is unavailable, and logs why by its code only. */
@Catch(StoreUnavailableError)
export class StoreUnavailableFilter implements ExceptionFilter<StoreUnavailableError> {
  readonly #adapterHost: HttpAdapterHost;

  /** A filter answering through this HTTP adapter. */
  constructor(adapterHost: HttpAdapterHost) {
    this.#adapterHost = adapterHost;
  }

  /** Sends the 503, with the body of Nest's own errors. */
  catch(error: StoreUnavailableError, host: ArgumentsHost): void {
    log("warn", "store unavailable", { code: error.code });
    const answer = new ServiceUnavailableException();
    const response = host.switchToHttp().getResponse<ServerResponse>();
    this.#adapterHost.httpAdapter.reply(response, answer.getResponse(), answer.getStatus());
  }
}
