import { describe, expect, it } from "vitest";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, SETTINGS, subagentOf, temporaryHome } from "../../helpers.ts";

describe("ProfileStore.rules", () => {
  it("gives the settings, SOUL.md and sub-agents of the last configuration, undefined before the first", () => {
    const store = new ProfileStore(temporaryHome(), subagentFiles, "claude-code");
    expect(store.rules).toBeUndefined();

    const subagents = [subagentOf()];
    store.install({ ...configurationMessage({ a: "a" }), soul: "Be kind.", subagents });
    expect(store.rules).toEqual({ settings: SETTINGS, soul: "Be kind.", subagents });
  });
});
