import {
  ConfigurationMessageSchema,
  PROTOCOL_VERSION,
  type Subagent,
} from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { ConfigurationSender } from "../../../src/agents/configuration-sender.ts";
import { configurationWithFiles, contentsOf, NEXT_COMMIT, SETTINGS } from "../../helpers.ts";

describe("ConfigurationSender.prepare", () => {
  it("gives a message the first time, then only the same identifier", () => {
    const sender = new ConfigurationSender([], PROTOCOL_VERSION);

    const first = sender.prepare(configurationWithFiles("one", "two"));
    const second = sender.prepare(configurationWithFiles("one", "two"));

    expect(ConfigurationMessageSchema.parse(first.message)).toEqual(first.message);
    expect(first.message?.id).toBe(first.id);
    expect(contentsOf(first.message)).toEqual(["one", "two"]);
    expect(second).toEqual({ id: first.id, message: undefined });
  });

  it("sends nothing for a commit that changes nothing for this agent", () => {
    const sender = new ConfigurationSender([], PROTOCOL_VERSION);
    const configuration = configurationWithFiles("one");
    sender.prepare(configuration);

    expect(sender.prepare({ ...configuration, commit: NEXT_COMMIT }).message).toBeUndefined();
  });

  it("sends only the content that changed", () => {
    const sender = new ConfigurationSender([], PROTOCOL_VERSION);
    sender.prepare(configurationWithFiles("one", "two"));

    const { message } = sender.prepare(configurationWithFiles("one", "changed"));
    expect(contentsOf(message)).toEqual([undefined, "changed"]);
  });

  it("sends again without contents when only the settings or SOUL.md changed", () => {
    const sender = new ConfigurationSender([], PROTOCOL_VERSION);
    const configuration = configurationWithFiles("one");
    const { id } = sender.prepare(configuration);

    const withSoul = sender.prepare({ ...configuration, soul: "Be kind." });
    const quicker = sender.prepare({
      ...configuration,
      settings: { ...SETTINGS, effort: "low" },
    });

    expect(new Set([id, withSoul.id, quicker.id]).size).toBe(3);
    expect(withSoul.message?.soul).toBe("Be kind.");
    expect(contentsOf(withSoul.message)).toEqual([undefined]);
    expect(quicker.message?.settings).toEqual({ ...SETTINGS, effort: "low" });
  });

  it("sends again without contents when only a sub-agent changed, in any of its fields", () => {
    const sender = new ConfigurationSender([], PROTOCOL_VERSION);
    const subagent: Subagent = { name: "a", description: "d", tools: "Read", instructions: "One" };
    const configuration = { ...configurationWithFiles("one"), subagents: [subagent] };
    const { id, message } = sender.prepare(configuration);
    expect(message?.subagents).toEqual([subagent]);
    expect(sender.prepare(structuredClone(configuration)).message).toBeUndefined();

    const ids = new Set([id]);
    for (const change of [{ tools: "Grep" }, { maxTurns: 5 }, { instructions: "Two" }]) {
      const changed = { ...subagent, ...change };
      const next = sender.prepare({ ...configuration, subagents: [changed] });
      expect(ConfigurationMessageSchema.parse(next.message)).toEqual(next.message);
      expect(next.message?.subagents).toEqual([changed]);
      expect(contentsOf(next.message)).toEqual([undefined]);
      ids.add(next.id);
    }
    expect(ids.size).toBe(4);
  });

  it("sends once a content that two files share", () => {
    const { message } = new ConfigurationSender([], PROTOCOL_VERSION).prepare(
      configurationWithFiles("same", "same"),
    );

    expect(contentsOf(message)).toEqual(["same", undefined]);
  });

  it("sends again a content that the previous configuration did not use: the agent forgot it", () => {
    const sender = new ConfigurationSender([], PROTOCOL_VERSION);
    sender.prepare(configurationWithFiles("one"));
    sender.prepare(configurationWithFiles("two"));

    expect(contentsOf(sender.prepare(configurationWithFiles("one")).message)).toEqual(["one"]);
  });

  it("does not send the contents that the agent said it holds", () => {
    const { message } = new ConfigurationSender([], PROTOCOL_VERSION).prepare(
      configurationWithFiles("one"),
    );
    const digests = message?.files.map((file) => file.digest) ?? [];

    const next = new ConfigurationSender(digests, PROTOCOL_VERSION).prepare(
      configurationWithFiles("one", "two"),
    );
    expect(contentsOf(next.message)).toEqual([undefined, "two"]);
  });

  it("gives every right to an agent of version 7, which requires permissions, and says nothing of them to the next", () => {
    const configuration = configurationWithFiles("one");

    const former = new ConfigurationSender([], 7).prepare(configuration);
    const next = new ConfigurationSender([], 8).prepare(configuration);

    expect(former.message?.settings).toEqual({ ...SETTINGS, permissions: "all" });
    expect(next.message?.settings).toEqual(SETTINGS);
  });
});
