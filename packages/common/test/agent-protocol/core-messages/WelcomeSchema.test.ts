import { describe, expect, it } from "vitest";

import { PROTOCOL_VERSION, type Welcome, WelcomeSchema } from "../../../src/index.ts";

const welcome: Welcome = { type: "welcome", protocolVersion: PROTOCOL_VERSION };
const followed = { turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11", sequence: 0 };

describe("WelcomeSchema", () => {
  it("names the turns that go on, with the last event settled, 0 for none", () => {
    const resuming: Welcome = { ...welcome, turns: [followed] };

    expect(WelcomeSchema.parse(resuming)).toEqual(resuming);
    expect(WelcomeSchema.parse(welcome)).toEqual(welcome);
  });

  it("names 1,000 turns at most", () => {
    const accepts = (count: number): boolean =>
      WelcomeSchema.safeParse({ ...welcome, turns: Array(count).fill(followed) }).success;

    expect(accepts(1_000)).toBe(true);
    expect(accepts(1_001)).toBe(false);
  });
});
