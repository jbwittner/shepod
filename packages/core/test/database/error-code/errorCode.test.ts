import { describe, expect, it } from "vitest";

import { errorCode } from "../../../src/database/error-code.ts";

describe("errorCode", () => {
  it("gives the code of a Postgres or network error", () => {
    expect(errorCode(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }))).toBe(
      "ECONNREFUSED",
    );
  });

  it("gives unknown for an error without a code, or for anything else", () => {
    expect(errorCode(new Error("Connection terminated unexpectedly"))).toBe("unknown");
    expect(errorCode(Object.assign(new Error("no code"), { code: undefined }))).toBe("unknown");
    expect(errorCode(null)).toBe("unknown");
    expect(errorCode("text")).toBe("unknown");
  });
});
