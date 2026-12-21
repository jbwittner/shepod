import { HttpStatus } from "@jbwittner/shepod-common";
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  UnauthorizedException,
} from "@nestjs/common";

/** The part of Express' response the filter needs. */
type EndableResponse = { status(code: number): { end(): void } };

/** Answers a refused call with a bare 401: a caller without the token learns nothing about the agent. */
@Catch(UnauthorizedException)
export class EmptyUnauthorizedFilter implements ExceptionFilter {
  /** Sends 401 with an empty body, instead of Nest's JSON error. */
  catch(_exception: UnauthorizedException, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<EndableResponse>().status(HttpStatus.unauthorized).end();
  }
}
