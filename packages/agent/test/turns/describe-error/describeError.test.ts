import { describe, expect, it } from "vitest";

import { describeError } from "../../../src/turns/describe-error.ts";

/** An error whose field with this name is this value. */
function errorWith(field: "name" | "message", value: unknown): Error {
  return Object.defineProperty(new RangeError("too long"), field, { value });
}

/** An error whose field with this name cannot be read. */
function unreadableError(field: "name" | "message"): Error {
  return Object.defineProperty(new RangeError("too long"), field, {
    get: () => {
      throw new Error("unreadable");
    },
  });
}

describe("describeError", () => {
  it("gives the name and the message of an error, apart", () => {
    expect(describeError(new RangeError("too long"))).toEqual({
      name: "RangeError",
      message: "too long",
    });
  });

  it.each([
    ["a text", "secret", "string"],
    ["nothing", undefined, "undefined"],
    ["an object that looks like an error", { name: "secret", message: "secret" }, "object"],
  ])("names only the type of %s that was thrown", (_, thrown, name) => {
    expect(describeError(thrown)).toEqual({ name, message: "" });
  });

  it("leaves out a field that is not a text", () => {
    expect(describeError(errorWith("name", 12))).toEqual({ name: "object", message: "too long" });
    expect(describeError(errorWith("message", 12))).toEqual({ name: "RangeError", message: "" });
  });

  it("keeps what it could read of an error that cannot be read", () => {
    expect(describeError(unreadableError("name"))).toEqual({ name: "object", message: "" });
    expect(describeError(unreadableError("message"))).toEqual({ name: "RangeError", message: "" });
  });
});
