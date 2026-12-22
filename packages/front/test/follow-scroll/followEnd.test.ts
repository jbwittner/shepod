import { describe, expect, it } from "vitest";

import { followEnd } from "../../src/lib/follow-scroll.ts";

describe("followEnd", () => {
  it("shows the end to a reader who follows, and leaves another one where they are", () => {
    const scroller = { scrollTop: 100, scrollHeight: 1000, clientHeight: 400 };
    followEnd(false, scroller);
    expect(scroller.scrollTop).toBe(100);
    followEnd(true, scroller);
    expect(scroller.scrollTop).toBe(1000);
  });

  it("does nothing once the conversation left the page", () => {
    expect(() => {
      followEnd(true, null);
    }).not.toThrow();
  });
});
