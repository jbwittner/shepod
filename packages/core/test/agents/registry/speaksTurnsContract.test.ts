import { TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { speaksTurnsContract } from "../../../src/agents/registry.ts";
import { fakeConnection } from "../../helpers.ts";

describe("speaksTurnsContract", () => {
  it("is true from the first version whose agents take turns", () => {
    for (const protocolVersion of [TURNS_PROTOCOL_VERSION, TURNS_PROTOCOL_VERSION + 1]) {
      expect(speaksTurnsContract(fakeConnection("i1", { protocolVersion }))).toBe(true);
    }
  });

  it("is false for an older contract", () => {
    const connection = fakeConnection("i1", { protocolVersion: TURNS_PROTOCOL_VERSION - 1 });
    expect(speaksTurnsContract(connection)).toBe(false);
  });
});
