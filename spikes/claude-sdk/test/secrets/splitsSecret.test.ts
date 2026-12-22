import { describe, expect, it } from "vitest";

import { splitsSecret } from "../../secrets.ts";
import { line, listSplits, SHAPED_TOKEN, textBlock } from "../helpers.ts";

/** A made-up token, not shaped like an Anthropic key. */
const TOKEN = "made-up-token-value";

describe("splitsSecret", () => {
  it.each(listSplits(TOKEN))("finds a token cut in %s and %s", (...chunks) => {
    expect(splitsSecret(textBlock(0, chunks), TOKEN)).toBe(true);
  });

  it.each(listSplits(SHAPED_TOKEN))("finds a key cut in %s and %s", (...chunks) => {
    expect(splitsSecret(textBlock(0, chunks), SHAPED_TOKEN)).toBe(true);
  });

  it("finds an e-mail address cut after its domain's first label", () => {
    const recording = textBlock(0, ["jane.doe@mail.example", ".org"]);

    expect(splitsSecret(recording, TOKEN)).toBe(true);
  });

  it("passes secrets that are whole in one delta or line, which redact() removes", () => {
    const recording =
      line({ result: `${TOKEN} jane@example.org /home/node/work` }) +
      textBlock(0, [`it is ${TOKEN}`, " from jane@example.org", " in /home/node/work"]);

    expect(splitsSecret(recording, TOKEN)).toBe(false);
  });
});
