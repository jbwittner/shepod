import { describe, expect, it } from "vitest";

import { holdsSecret } from "../../secrets.ts";
import { line, listSplits, redactLines, SHAPED_TOKEN, streamEvent, textBlock } from "../helpers.ts";

/** A made-up token, not shaped like an Anthropic key. */
const TOKEN = "made-up-token-value";

/** One delta of the given content block. */
function delta(index: number, value: Record<string, string>): string {
  return streamEvent({ type: "content_block_delta", index, delta: value });
}

describe("holdsSecret", () => {
  it("finds a token split over two deltas", () => {
    const recording = textBlock(0, ["it is made-up-to", "ken-value."]);

    expect(holdsSecret(recording, TOKEN)).toBe(true);
  });

  it("finds a token split over three deltas", () => {
    const recording = textBlock(0, ["made-up", "-token", "-value"]);

    expect(holdsSecret(recording, TOKEN)).toBe(true);
  });

  it("finds a split key without knowing the token", () => {
    const recording = textBlock(0, ["sk-a", "nt-made-up"]);

    expect(holdsSecret(recording, undefined)).toBe(true);
  });

  it("finds a split e-mail address", () => {
    const recording = textBlock(0, ["jane.doe@exam", "ple.org"]);

    expect(holdsSecret(recording, undefined)).toBe(true);
  });

  it("joins thinking and tool input deltas too", () => {
    const thinking =
      delta(0, { type: "thinking_delta", thinking: "made-up-to" }) +
      delta(0, { type: "thinking_delta", thinking: "ken-value" });
    const input =
      delta(0, { type: "input_json_delta", partial_json: '{"a":"made-up-to' }) +
      delta(0, { type: "input_json_delta", partial_json: 'ken-value"}' });

    expect(holdsSecret(thinking, TOKEN)).toBe(true);
    expect(holdsSecret(input, TOKEN)).toBe(true);
  });

  it("joins each content block apart when their deltas are interleaved", () => {
    const recording = [
      delta(0, { type: "text_delta", text: "made-up-to" }),
      delta(1, { type: "text_delta", text: "nothing" }),
      delta(0, { type: "text_delta", text: "ken-value" }),
    ].join("");

    expect(holdsSecret(recording, TOKEN)).toBe(true);
  });

  it("does not join a block with the next one that takes its index", () => {
    const recording = textBlock(0, ["made-up-to"]) + textBlock(0, ["ken-value"]);

    expect(holdsSecret(recording, TOKEN)).toBe(false);
  });

  it("finds a secret left whole in a line", () => {
    expect(holdsSecret(line({ result: "jane@example.org" }), undefined)).toBe(true);
  });

  it("takes a line it cannot read for a secret", () => {
    expect(holdsSecret('{"result":"cut', undefined)).toBe(true);
  });

  it("finds the tail of a key whose start was redacted in its own line", () => {
    const written = redactLines(textBlock(0, ["sk-ant-oat01-MADE", "UPAAAABBBBCCCC"]), undefined);

    expect(written).toContain("UPAAAABBBBCCCC");
    expect(holdsSecret(written, undefined)).toBe(true);
  });

  it("finds the end of an e-mail address whose start was redacted in its own line", () => {
    const written = redactLines(textBlock(0, ["jane.doe@mail.example", ".org"]), undefined);

    expect(holdsSecret(written, undefined)).toBe(true);
  });

  it("finds a home path redacted in a delta, since what followed it cannot be told", () => {
    const written = redactLines(textBlock(0, ["/home/ja", "ne"]), undefined);

    expect(holdsSecret(written, undefined)).toBe(true);
  });

  it.each(listSplits(SHAPED_TOKEN))(
    "finds a key cut in %s and %s, raw or redacted",
    (...chunks) => {
      const raw = textBlock(0, chunks);

      expect(holdsSecret(raw, undefined)).toBe(true);
      expect(holdsSecret(redactLines(raw, undefined), undefined)).toBe(true);
      expect(holdsSecret(redactLines(raw, SHAPED_TOKEN), undefined)).toBe(true);
    },
  );

  it("passes a clean recording", () => {
    const recording =
      line({ type: "system", session_id: "0b0c8a1e", cwd: "<home>/work" }) +
      textBlock(0, ["- one\n", "- two"]) +
      line({ type: "result", result: "<token> <email> <home>" });

    expect(holdsSecret(recording, TOKEN)).toBe(false);
  });
});
