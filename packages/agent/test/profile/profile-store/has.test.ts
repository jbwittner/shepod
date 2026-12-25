import { describe, expect, it } from "vitest";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, temporaryHome } from "../../helpers.ts";

describe("ProfileStore.has", () => {
  it("is true for the last configuration only, and for none before the first", () => {
    const store = new ProfileStore(temporaryHome(), subagentFiles, "claude-code");
    const first = configurationMessage({ java: "One" });
    const second = configurationMessage({ java: "Two" });
    expect(store.has(first.id)).toBe(false);

    store.install(first);
    expect(store.has(first.id)).toBe(true);
    store.install(second);
    expect(store.has(first.id)).toBe(false);
    expect(store.has(second.id)).toBe(true);
  });
});
