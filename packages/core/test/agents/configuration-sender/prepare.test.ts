import { ConfigurationMessageSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { ConfigurationSender } from "../../../src/agents/configuration-sender.ts";
import { configurationWithFiles, contentsOf, NEXT_COMMIT, SETTINGS } from "../../helpers.ts";

describe("ConfigurationSender.prepare", () => {
  it("gives a message the first time, then only the same identifier", () => {
    const sender = new ConfigurationSender([]);

    const first = sender.prepare(configurationWithFiles("one", "two"));
    const second = sender.prepare(configurationWithFiles("one", "two"));

    expect(ConfigurationMessageSchema.parse(first.message)).toEqual(first.message);
    expect(first.message?.id).toBe(first.id);
    expect(contentsOf(first.message)).toEqual(["one", "two"]);
    expect(second).toEqual({ id: first.id, message: undefined });
  });

  it("sends nothing for a commit that changes nothing for this agent", () => {
    const sender = new ConfigurationSender([]);
    const configuration = configurationWithFiles("one");
    sender.prepare(configuration);

    expect(sender.prepare({ ...configuration, commit: NEXT_COMMIT }).message).toBeUndefined();
  });

  it("sends only the content that changed", () => {
    const sender = new ConfigurationSender([]);
    sender.prepare(configurationWithFiles("one", "two"));

    const { message } = sender.prepare(configurationWithFiles("one", "changed"));
    expect(contentsOf(message)).toEqual([undefined, "changed"]);
  });

  it("sends again without contents when only the settings or SOUL.md changed", () => {
    const sender = new ConfigurationSender([]);
    const configuration = configurationWithFiles("one");
    const { id } = sender.prepare(configuration);

    const withSoul = sender.prepare({ ...configuration, soul: "Be kind." });
    const readOnly = sender.prepare({
      ...configuration,
      settings: { ...SETTINGS, permissions: "read-only" },
    });

    expect(new Set([id, withSoul.id, readOnly.id]).size).toBe(3);
    expect(withSoul.message?.soul).toBe("Be kind.");
    expect(contentsOf(withSoul.message)).toEqual([undefined]);
    expect(readOnly.message?.settings).toEqual({ ...SETTINGS, permissions: "read-only" });
  });

  it("sends once a content that two files share", () => {
    const { message } = new ConfigurationSender([]).prepare(configurationWithFiles("same", "same"));

    expect(contentsOf(message)).toEqual(["same", undefined]);
  });

  it("sends again a content that the previous configuration did not use: the agent forgot it", () => {
    const sender = new ConfigurationSender([]);
    sender.prepare(configurationWithFiles("one"));
    sender.prepare(configurationWithFiles("two"));

    expect(contentsOf(sender.prepare(configurationWithFiles("one")).message)).toEqual(["one"]);
  });

  it("does not send the contents that the agent said it holds", () => {
    const { message } = new ConfigurationSender([]).prepare(configurationWithFiles("one"));
    const digests = message?.files.map((file) => file.digest) ?? [];

    const next = new ConfigurationSender(digests).prepare(configurationWithFiles("one", "two"));
    expect(contentsOf(next.message)).toEqual([undefined, "two"]);
  });
});
