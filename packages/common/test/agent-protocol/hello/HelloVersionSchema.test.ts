import { describe, expect, it } from "vitest";

import { HelloVersionSchema, PROTOCOL_VERSION } from "../../../src/index.ts";

describe("HelloVersionSchema", () => {
  it("reads the version of a hello whatever its other fields, which it leaves out", () => {
    const hello = {
      type: "hello",
      protocolVersion: PROTOCOL_VERSION + 1,
      agent: 1,
      newField: true,
    };
    expect(HelloVersionSchema.parse(hello)).toEqual({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION + 1,
    });
  });

  it.each([undefined, "2", 0, 1.5])("rejects %j as a version", (protocolVersion) => {
    expect(HelloVersionSchema.safeParse({ type: "hello", protocolVersion }).success).toBe(false);
  });

  it("rejects another message", () => {
    const message = { type: "welcome", protocolVersion: PROTOCOL_VERSION };
    expect(HelloVersionSchema.safeParse(message).success).toBe(false);
  });
});
