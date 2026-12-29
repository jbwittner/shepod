import { describe, expect, it } from "vitest";

import { pendingDeletionsLabel } from "../../src/lib/agent-label.ts";
import { agentOf } from "../helpers.ts";

describe("pendingDeletionsLabel", () => {
  it("counts the deletions that the agent did not confirm", () => {
    expect(pendingDeletionsLabel(agentOf({ pendingDeletions: 1 }))).toBe("1 deletion waiting");
    expect(pendingDeletionsLabel(agentOf({ pendingDeletions: 3 }))).toBe("3 deletions waiting");
  });

  it("says nothing when there is none, or when the core does not know", () => {
    expect(pendingDeletionsLabel(agentOf({ pendingDeletions: 0 }))).toBeUndefined();
    expect(pendingDeletionsLabel(agentOf())).toBeUndefined();
  });
});
