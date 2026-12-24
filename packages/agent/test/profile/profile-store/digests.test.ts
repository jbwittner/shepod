import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, digestOf, temporaryHome } from "../../helpers.ts";

describe("ProfileStore.digests", () => {
  it("names the contents of the last configuration only, so that the memory stays bounded", () => {
    const store = new ProfileStore(temporaryHome(), subagentFiles, "claude-code");
    expect(store.digests).toEqual([]);
    store.install(configurationMessage({ a: "a", b: "b" }));
    store.install(configurationMessage({ b: "b", c: "c" }));

    expect(store.digests).toEqual([digestOf("b"), digestOf("c")]);
  });

  it("finds the contents again on the disk after a restart, except those that were changed", () => {
    const home = temporaryHome();
    new ProfileStore(home, subagentFiles, "claude-code").install(
      configurationMessage({ a: "a", b: "b" }),
    );
    writeFileSync(join(home, ".shepod/profile/skills/b/SKILL.md"), "changed");

    const { digests } = new ProfileStore(home, subagentFiles, "claude-code");
    expect(digests).toContain(digestOf("a"));
    expect(digests).not.toContain(digestOf("b"));
  });
});
