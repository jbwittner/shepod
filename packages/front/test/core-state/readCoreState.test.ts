import { describe, expect, it } from "vitest";

import { readCoreState } from "../../src/lib/core-state.ts";
import { answering, unreachable } from "../helpers.ts";

describe("readCoreState", () => {
  it("reads the state from /readyz, whose 503 has a body too", async () => {
    const core = answering(200, { status: "ready" });
    expect(await readCoreState(core.fetcher)).toBe("ready");
    expect(core.sent).toEqual([{ path: "/readyz", method: "GET", body: undefined }]);
    const failing = answering(503, { status: "database_unavailable" });
    expect(await readCoreState(failing.fetcher)).toBe("database unavailable");
  });

  it("is unreachable when the core does not answer, or answers something else", async () => {
    expect(await readCoreState(unreachable())).toBe("unreachable");
    expect(await readCoreState(answering(502).fetcher)).toBe("unreachable");
  });
});
