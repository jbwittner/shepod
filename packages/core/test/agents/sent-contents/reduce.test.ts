import { SentTurnStartSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { SentContents } from "../../../src/agents/sent-contents.ts";
import { contentsOf, turnWithFiles } from "../../helpers.ts";

describe("SentContents.reduce", () => {
  it("sends each content once, then only its digest", () => {
    const sent = new SentContents([]);

    const first = sent.reduce(turnWithFiles("one", "two"));
    const second = sent.reduce(turnWithFiles("one", "two"));

    expect(SentTurnStartSchema.parse(first)).toEqual(first);
    expect(contentsOf(first)).toEqual(["one", "two"]);
    expect(contentsOf(second)).toEqual([undefined, undefined]);
    expect(second.configuration?.files.map((file) => file.digest)).toEqual(
      first.configuration?.files.map((file) => file.digest),
    );
  });

  it("sends only the content that changed", () => {
    const sent = new SentContents([]);
    sent.reduce(turnWithFiles("one", "two"));

    expect(contentsOf(sent.reduce(turnWithFiles("one", "changed")))).toEqual([
      undefined,
      "changed",
    ]);
  });

  it("sends once a content that two files share", () => {
    const sent = new SentContents([]);

    expect(contentsOf(sent.reduce(turnWithFiles("same", "same")))).toEqual(["same", undefined]);
  });

  it("sends again a content that the previous turn did not use: the agent forgot it", () => {
    const sent = new SentContents([]);
    sent.reduce(turnWithFiles("one"));
    sent.reduce(turnWithFiles("two"));

    expect(contentsOf(sent.reduce(turnWithFiles("one")))).toEqual(["one"]);
  });

  it("does not send what the agent said it holds", () => {
    const { configuration } = new SentContents([]).reduce(turnWithFiles("one"));
    const digests = configuration?.files.map((file) => file.digest) ?? [];

    expect(contentsOf(new SentContents(digests).reduce(turnWithFiles("one", "two")))).toEqual([
      undefined,
      "two",
    ]);
  });

  it("leaves a turn without a configuration as it is, and forgets nothing", () => {
    const sent = new SentContents([]);
    sent.reduce(turnWithFiles("one"));
    const { configuration: _configuration, ...turn } = turnWithFiles("one");

    expect(sent.reduce(turn)).toEqual(turn);
    expect(contentsOf(sent.reduce(turnWithFiles("one")))).toEqual([undefined]);
  });
});
