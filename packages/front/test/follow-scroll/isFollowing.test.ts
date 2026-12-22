import { describe, expect, it } from "vitest";

import { isFollowing } from "../../src/lib/follow-scroll.ts";

const VIEWPORT = { scrollHeight: 1000, clientHeight: 400 };

describe("isFollowing", () => {
  it("follows once the reader is at the bottom, or almost", () => {
    expect(isFollowing(false, 0, { ...VIEWPORT, scrollTop: 600 })).toBe(true);
    expect(isFollowing(false, 0, { ...VIEWPORT, scrollTop: 570 })).toBe(true);
  });

  it("stops following when the reader scrolls up", () => {
    expect(isFollowing(true, 600, { ...VIEWPORT, scrollTop: 400 })).toBe(false);
  });

  it("stops following on the smallest scroll up, so that an answer never pulls the reader back", () => {
    expect(isFollowing(true, 600, { ...VIEWPORT, scrollTop: 595 })).toBe(false);
  });

  it("goes on following when the content became shorter, which leaves the reader at the bottom", () => {
    expect(isFollowing(true, 700, { ...VIEWPORT, scrollTop: 600 })).toBe(true);
  });

  it("goes on following when the answer grew before the browser told the last scroll", () => {
    expect(isFollowing(true, 600, { ...VIEWPORT, scrollHeight: 2000, scrollTop: 600 })).toBe(true);
  });

  it("does not follow a reader who comes back down without reaching the bottom", () => {
    expect(isFollowing(false, 100, { ...VIEWPORT, scrollTop: 300 })).toBe(false);
  });
});
