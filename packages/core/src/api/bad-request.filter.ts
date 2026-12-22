import type { ServerResponse } from "node:http";

import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  type ExceptionFilter,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";

/** Answers every 400 alike: the JSON parser's own message quotes the body, which may hold a private text. */
@Catch(BadRequestException)
export class BadRequestFilter implements ExceptionFilter<BadRequestException> {
  readonly #adapterHost: HttpAdapterHost;

  /** A filter answering through this HTTP adapter. */
  constructor(adapterHost: HttpAdapterHost) {
    this.#adapterHost = adapterHost;
  }

  /** Sends the 400, with the body of Nest's own errors and without the given message. */
  catch(_error: BadRequestException, host: ArgumentsHost): void {
    const answer = new BadRequestException();
    const response = host.switchToHttp().getResponse<ServerResponse>();
    this.#adapterHost.httpAdapter.reply(response, answer.getResponse(), answer.getStatus());
  }
}
