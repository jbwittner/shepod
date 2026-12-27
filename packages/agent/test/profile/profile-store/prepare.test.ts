import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ConfigurationMessage } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, subagentOf, temporaryHome } from "../../helpers.ts";

/** A configuration for each setting that Codex cannot apply yet, alone. */
const CODEX_REFUSALS: [string, ConfigurationMessage][] = [
  [
    "permissions: read-only",
    {
      ...configurationMessage({}),
      settings: { ...configurationMessage({}).settings, permissions: "read-only" },
    },
  ],
  [
    "disable-model-invocation of the skill java",
    configurationMessage({ java: "---\ndisable-model-invocation: true\n---\n" }),
  ],
  [
    "tools of the sub-agent reviewer",
    { ...configurationMessage({}), subagents: [subagentOf({ tools: "Read" })] },
  ],
];

describe("ProfileStore.prepare", () => {
  it("gives the folder of the last configuration", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    store.install({ ...configurationMessage({}), soul: "Be kind." });

    expect(store.prepare()).toBe(join(home, ".shepod/profile"));
  });

  it("puts back the files that an earlier turn changed or removed", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    store.install(configurationMessage({ a: "a", b: "b" }));
    writeFileSync(join(home, ".shepod/profile/skills/a/SKILL.md"), "changed");
    rmSync(join(home, ".shepod/profile/skills/b"), { recursive: true });

    store.prepare();

    expect(readFileSync(join(home, ".shepod/profile/skills/a/SKILL.md"), "utf8")).toBe("a");
    expect(readFileSync(join(home, ".shepod/profile/skills/b/SKILL.md"), "utf8")).toBe("b");
  });

  it("puts back a sub-agent that an earlier turn changed, with its limits", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    const path = join(home, ".shepod/profile/agents/reviewer.md");
    store.install({ ...configurationMessage({}), subagents: [subagentOf({ tools: "Read" })] });
    writeFileSync(path, "---\nname: reviewer\ndescription: Reviews\n---\n");

    store.prepare();

    expect(readFileSync(path, "utf8")).toBe(
      "---\nname: reviewer\ndescription: Reviews\ntools: Read\n---\nYou review.\n",
    );
  });

  it("throws before the first configuration", () => {
    expect(() => new ProfileStore(temporaryHome(), subagentFiles, "claude-code").prepare()).toThrow(
      "no configuration",
    );
  });

  it.each(CODEX_REFUSALS)(
    "refuses %s for a Codex agent by its name, and writes nothing",
    (setting, message) => {
      const home = temporaryHome();
      const store = new ProfileStore(home, subagentFiles, "codex");
      store.install(message);

      expect(() => store.prepare()).toThrow(`Codex agents cannot apply ${setting} yet.`);
      expect(existsSync(join(home, ".shepod/profile"))).toBe(false);
    },
  );

  it.each(["claude-code", undefined] as const)(
    "applies every setting for the provider %s",
    (provider) => {
      for (const [, message] of CODEX_REFUSALS) {
        const home = temporaryHome();
        const store = new ProfileStore(home, subagentFiles, provider);
        store.install(message);

        expect(store.prepare()).toBe(join(home, ".shepod/profile"));
      }
    },
  );

  it("accepts for a Codex agent a SOUL.md, skills, a limit of steps and every right", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "codex");
    const message = configurationMessage({ java: "Java" });
    store.install({ ...message, settings: { ...message.settings, maxTurns: 3 }, soul: "Be kind." });

    expect(store.prepare()).toBe(join(home, ".shepod/profile"));
  });
});
