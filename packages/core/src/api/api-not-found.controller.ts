import { CorePath, HttpStatus } from "@jbwittner/shepod-common";
import { All, Controller, Res } from "@nestjs/common";

/** The part of Express' response a route needs to set its status and still return its body. */
type StatusSetter = { status(code: number): unknown };

/** Answer to an API route that does not exist. */
type NotFound = { error: string };

/** Catches unknown API routes, so that they never get the front end's index.html. */
@Controller(CorePath.apiPrefix)
export class ApiNotFoundController {
  /** 404 in JSON, whatever the method. */
  @All("{*path}")
  notFound(@Res({ passthrough: true }) response: StatusSetter): NotFound {
    response.status(HttpStatus.notFound);
    return { error: "not found" };
  }
}
