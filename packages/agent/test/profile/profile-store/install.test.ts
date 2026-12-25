import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, digestOf, subagentOf, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ProfileStore.install", () => {
  it("writes the files on the agent's disk at once, where they stay", () => {
    const home = temporaryHome();
    new ProfileStore(home, subagentFiles, "claude-code").install(
      configurationMessage({ java: "Java" }),
    );

    expect(readFileSync(join(home, ".shepod/profile/skills/java/SKILL.md"), "utf8")).toBe("Java");
  });

  it("writes the sub-agents beside the skills, and removes those that are no longer sent", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    const path = join(home, ".shepod/profile/agents/reviewer.md");
    store.install({ ...configurationMessage({ java: "Java" }), subagents: [subagentOf()] });
    expect(readFileSync(path, "utf8")).toBe(
      "---\nname: reviewer\ndescription: Reviews\n---\nYou review.\n",
    );

    store.install(configurationMessage({ java: "Java" }));
    expect(existsSync(path)).toBe(false);
  });

  it("keeps a configuration whose sub-agent is refused, and logs none of its words", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new ProfileStore(temporaryHome(), subagentFiles, "claude-code");
    const message = configurationMessage({});
    message.subagents = [subagentOf({ name: "secret-name", description: "secret --- words" })];

    store.install(message);

    expect(store.has(message.id)).toBe(true);
    expect(log.mock.calls.flat().join()).toContain("the profile was not installed");
    expect(log.mock.calls.flat().join()).not.toContain("secret");
    expect(() => store.prepare()).toThrow("three dashes");
  });

  it("completes a file known by its digest, from the previous configuration or from the disk", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    store.install(configurationMessage({ java: "Java", old: "Old" }));
    store.install(configurationMessage({ java: "Java" }, ["java"]));
    expect(existsSync(join(home, ".shepod/profile/skills/old"))).toBe(false);

    const restarted = new ProfileStore(home, subagentFiles, "claude-code");
    restarted.install(configurationMessage({ java: "Java", copy: "Java" }, ["java", "copy"]));
    expect(readFileSync(join(home, ".shepod/profile/skills/copy/SKILL.md"), "utf8")).toBe("Java");
  });

  it("throws for a content it does not hold, and keeps the configuration it had", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    const first = configurationMessage({ java: "Java" });
    store.install(first);
    const wrong = configurationMessage({ java: "Java", other: "Other" }, ["java", "other"]);

    expect(() => {
      store.install(wrong);
    }).toThrow("the core did not send a content of the profile");
    expect(store.has(first.id)).toBe(true);
    expect(store.has(wrong.id)).toBe(false);
  });

  it("throws for a content that is not the one of its digest, and holds nothing of it", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    const first = configurationMessage({ java: "Java" });
    store.install(first);
    const wrong = configurationMessage({ java: "Java", other: "Other" });
    for (const file of wrong.files) {
      file.content = Buffer.from("Wrong").toString("base64");
    }

    expect(() => {
      store.install(wrong);
    }).toThrow("a content of the profile is not the one that its digest names");
    expect(store.has(first.id)).toBe(true);
    expect(store.digests).toEqual([digestOf("Java")]);
  });

  it("keeps a configuration that the disk refuses: the turn will say so", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const home = join(temporaryHome(), "file");
    writeFileSync(home, "not a folder");
    const store = new ProfileStore(home, subagentFiles, "claude-code");
    const message = configurationMessage({ java: "Java" });

    store.install(message);

    expect(store.has(message.id)).toBe(true);
    expect(() => store.prepare()).toThrow();
  });
});
