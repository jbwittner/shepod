import { describe, expect, it } from "vitest";

import { KnownContents } from "../../../src/core-connection/known-contents.ts";
import { digestOf, sentTurn } from "../../helpers.ts";

/** A file that the core sends with its content, and the same one by its digest only. */
const WHOLE = {
  path: "skills/a/SKILL.md",
  isExecutable: false,
  digest: digestOf("a"),
  content: "YQ==",
};
const KNOWN = { path: "skills/a/SKILL.md", isExecutable: false, digest: digestOf("a") };

describe("KnownContents.complete", () => {
  it("gives a turn its contents, received with it or with the previous one", () => {
    const known = new KnownContents();
    const file = { path: "skills/a/SKILL.md", isExecutable: false, content: "YQ==" };

    expect(known.complete(sentTurn(WHOLE)).configuration?.files).toEqual([file]);
    expect(known.complete(sentTurn(KNOWN)).configuration?.files).toEqual([file]);
  });

  it("gives its content to each of two files that share it", () => {
    const other = { ...KNOWN, path: "skills/b/SKILL.md" };
    const turn = new KnownContents().complete(sentTurn(WHOLE, other));

    expect(turn.configuration?.files.map((file) => file.content)).toEqual(["YQ==", "YQ=="]);
  });

  it("throws for a content it does not hold, and keeps those it holds", () => {
    const known = new KnownContents();
    known.complete(sentTurn(WHOLE));

    expect(() => known.complete(sentTurn({ ...KNOWN, digest: digestOf("b") }))).toThrow(
      "the core did not send a content of the profile",
    );
    expect(known.digests).toEqual([digestOf("a")]);
  });

  it("leaves a turn without a configuration as it is, and forgets nothing", () => {
    const known = new KnownContents();
    known.complete(sentTurn(WHOLE));

    const { configuration: _configuration, ...turn } = sentTurn();

    expect(known.complete(turn)).toEqual(turn);
    expect(known.digests).toEqual([digestOf("a")]);
  });
});
