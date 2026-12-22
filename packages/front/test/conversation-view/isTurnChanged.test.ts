import { describe, expect, it } from "vitest";

import { EMPTY_VIEW, isTurnChanged } from "../../src/lib/conversation-view.ts";
import { FIRST_TURN, SECOND_TURN, viewOf } from "../helpers.ts";

const MESSAGE = { kind: "user_message", turnId: FIRST_TURN, text: "Hello" } as const;
const STARTED = { kind: "turn_started", turnId: FIRST_TURN } as const;
const TEXT = { kind: "text", turnId: FIRST_TURN, text: "Hi" } as const;
const COMPLETED = { kind: "turn_completed", turnId: FIRST_TURN } as const;

describe("isTurnChanged", () => {
  it("is true when a turn started, and when it ended", () => {
    expect(isTurnChanged(viewOf([MESSAGE]), viewOf([MESSAGE, STARTED]))).toBe(true);
    const ended = viewOf([MESSAGE, STARTED, COMPLETED]);
    expect(isTurnChanged(viewOf([MESSAGE, STARTED]), ended)).toBe(true);
  });

  it("is true when a turn started and ended between the two views", () => {
    const ended = viewOf([MESSAGE, STARTED, COMPLETED]);
    expect(isTurnChanged(viewOf([MESSAGE]), ended)).toBe(true);
    expect(isTurnChanged(EMPTY_VIEW, ended)).toBe(true);
  });

  it("is false when the answer only grew, or a message only waits", () => {
    const running = viewOf([MESSAGE, STARTED]);
    const next = { kind: "user_message", turnId: SECOND_TURN, text: "And then?" } as const;
    expect(isTurnChanged(running, viewOf([MESSAGE, STARTED, TEXT]))).toBe(false);
    expect(isTurnChanged(running, viewOf([MESSAGE, STARTED, next]))).toBe(false);
  });
});
