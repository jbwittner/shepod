import { describe, expect, it } from "vitest";

import { signInMessage } from "../../src/lib/session.ts";

describe("signInMessage", () => {
  it("says the token is not this instance's", () => {
    expect(signInMessage("wrong_token")).toBe("This is not the access token of this instance.");
  });

  it("says the core cannot be reached", () => {
    expect(signInMessage("unreachable")).toBe("The core cannot be reached. Try again in a moment.");
  });

  it("says to wait after too many attempts", () => {
    expect(signInMessage("too_many_attempts")).toBe(
      "Too many wrong tokens were tried. Wait a minute, then try again.",
    );
  });

  it("says the browser kept no session cookie, and how to open Shepod so that it does", () => {
    expect(signInMessage("cookie_refused")).toBe(
      "Your browser kept no session: open Shepod over HTTPS, or on localhost or 127.0.0.1.",
    );
  });

  it("says nothing once signed in", () => {
    expect(signInMessage("signed_in")).toBeUndefined();
  });
});
