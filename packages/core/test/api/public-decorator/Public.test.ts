import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";

import { IS_PUBLIC_KEY, Public } from "../../../src/api/public.decorator.ts";

/** A route class with one public and one guarded handler. */
class Routes {
  /** Open without a session. */
  @Public()
  open(): void {
    // Only its metadata matters.
  }

  /** Needs a session. */
  guarded(): void {
    // Only its metadata matters.
  }
}

describe("Public", () => {
  it("marks a handler open without a session, and only that handler", () => {
    const reflector = new Reflector();
    expect(reflector.get<boolean | undefined>(IS_PUBLIC_KEY, Routes.prototype.open)).toBe(true);
    expect(
      reflector.get<boolean | undefined>(IS_PUBLIC_KEY, Routes.prototype.guarded),
    ).toBeUndefined();
  });
});
