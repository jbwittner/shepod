import { describe, expect, it } from "vitest";

import { turnStartedContent } from "../../../src/conversations/event-content.ts";
import { COMMIT } from "../../helpers.ts";

describe("turnStartedContent", () => {
  it("names the commit only when the turn has one", () => {
    expect(turnStartedContent(COMMIT)).toEqual({ kind: "turn_started", commit: COMMIT });
    expect(turnStartedContent(undefined)).toStrictEqual({ kind: "turn_started" });
  });
});
