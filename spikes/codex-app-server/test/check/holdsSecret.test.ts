import { describe, expect, it } from "vitest";

import { holdsSecret } from "../../check.ts";
import { redact } from "../../redact.ts";
import {
  listSplits,
  MADE_UP_EMAIL,
  MADE_UP_JWT,
  MADE_UP_KEY,
  receivedLine,
  streamedMessage,
} from "../helpers.ts";

/** What places a delta in its turn. */
const PLACE = { threadId: "thread-1", turnId: "turn-1", itemId: "item-1" };

/** The transcript as it is written: each line redacted on its own. */
function redactLines(transcript: string): string {
  const lines = transcript.split("\n").filter((line) => line !== "");
  return lines.map((line) => `${JSON.stringify(redact(JSON.parse(line)))}\n`).join("");
}

describe("holdsSecret", () => {
  it.each([...listSplits(MADE_UP_JWT), ...listSplits(MADE_UP_KEY), ...listSplits(MADE_UP_EMAIL)])(
    "finds a secret cut in %s and %s over two deltas, raw or redacted",
    (...deltas) => {
      const raw = streamedMessage(deltas);

      expect(holdsSecret(raw)).toBe(true);
      expect(holdsSecret(redactLines(raw))).toBe(true);
    },
  );

  it.each([
    ["item/plan/delta", PLACE],
    ["item/reasoning/summaryTextDelta", { ...PLACE, summaryIndex: 0 }],
    ["item/reasoning/textDelta", { ...PLACE, contentIndex: 0 }],
    ["item/commandExecution/outputDelta", PLACE],
    ["item/fileChange/outputDelta", PLACE],
    ["thread/sample/textDelta", { requestId: 4 }],
    ["thread/realtime/item/transcript/delta", { threadId: "thread-1", itemId: "item-1" }],
    ["thread/realtime/transcript/delta", { threadId: "thread-1", role: "assistant" }],
  ])("joins the deltas of %s", (method, place) => {
    const transcript = ["it is jane.doe@exam", "ple.org"]
      .map((delta) => receivedLine({ method, params: { ...place, delta } }))
      .join("");

    expect(holdsSecret(transcript)).toBe(true);
  });

  it("joins what is typed in a running command", () => {
    const transcript = ["jane.doe@exam", "ple.org"]
      .map((stdin) =>
        receivedLine({
          method: "item/commandExecution/terminalInteraction",
          params: { ...PLACE, processId: "1", stdin },
        }),
      )
      .join("");

    expect(holdsSecret(transcript)).toBe(true);
  });

  it.each([
    ["command/exec/outputDelta", "processId"],
    ["process/outputDelta", "processHandle"],
  ])("decodes and joins the base64 deltas of %s", (method, handle) => {
    const bytes = Buffer.from("é jane.doe@example.org");
    const transcript = [bytes.subarray(0, 1), bytes.subarray(1, 15), bytes.subarray(15)]
      .map((chunk, index) =>
        receivedLine({
          method,
          params: {
            [handle]: "1",
            stream: "stdout",
            deltaBase64: chunk.toString("base64"),
            capReached: index === 2,
          },
        }),
      )
      .join("");

    expect(holdsSecret(transcript)).toBe(true);
  });

  it("joins each item apart when their deltas are interleaved", () => {
    const transcript = [
      streamedMessage(["jane.doe@exam"], "item-1"),
      streamedMessage(["nothing"], "item-2"),
      streamedMessage(["ple.org"], "item-1"),
    ].join("");

    expect(holdsSecret(transcript)).toBe(true);
  });

  it("does not join the deltas of two items", () => {
    const transcript = [
      streamedMessage(["jane.doe@exam"], "item-1"),
      streamedMessage(["ple.org"], "item-2"),
    ].join("");

    expect(holdsSecret(transcript)).toBe(false);
  });

  it.each(listSplits('{"plan_type":"plus","resets_at":1812345678,"workspace_name":"Jane\'s"}'))(
    "finds the state of the subscription cut in %s and %s, unless each half masks its own",
    (...deltas) => {
      const written = deltas.map((delta) => redact(delta)).join("");
      const isWellMasked = written === redact(deltas.join(""));

      expect(holdsSecret(streamedMessage(deltas))).toBe(true);
      expect(holdsSecret(redactLines(streamedMessage(deltas))) || isWellMasked).toBe(true);
    },
  );

  it.each([
    ["chatgpt-account-id: 0b0c8a1e-9999-4000-8000-000000000000 end", "9999-4000"],
    ["window_minutes=300 left", "300"],
    ["account 0b0c8a1e-9999-4000-8000-000000000000 is not allowed", "9999-4000"],
    ["to jo%2Bmade%40mail.example.org", "%2Bmade%40mail"],
    ['{"accounts":[{"id":"x","name":"Zoe Quux"}],"a":1}', "Zoe Quux"],
    ['plan_type: Some(Plus), account_id: Some("0b0c8a1e-9999") }', "0b0c8a1e-9999"],
    ["plan_type: Some(Known(Plus)), a", "Plus"],
    ["workspace_name: Jane Doe's crew", "Doe's crew"],
    [["Authorization: Bearer mAdE", "uP0123opaque"].join(""), "mAdEuP0123opaque"],
    [["sent Bearer mAdE", "uP0123opaqueToken there"].join(""), "mAdEuP0123opaque"],
    [["see r", "t_", "MADEUP7".repeat(4)].join(""), "MADEUP7".repeat(4)],
    ["GET /accounts/0b0c8a1e-9999-4000-8000-000000000000/x", "0b0c8a1e-9999"],
    [["Enter this one-time code\n   MADE", "-UPCOD\n"].join(""), "UPCOD"],
    ["Heads up, you have less than 25% of your 5h limit left", "25%"],
  ])("finds, wherever it is cut in two deltas, unless it is well masked: %j", (text, secret) => {
    const traces = Array.from({ length: secret.length - 1 }, (_, index) =>
      secret.slice(index, index + 2),
    );
    for (const deltas of listSplits(text)) {
      const written = deltas.map((delta) => redact(delta)).join("");
      const isWellMasked = !traces.some((trace) => written.includes(trace));

      expect(holdsSecret(streamedMessage(deltas))).toBe(true);
      expect(holdsSecret(redactLines(streamedMessage(deltas))) || isWellMasked).toBe(true);
    }
  });

  it("passes a value that is null, wherever it is cut in two deltas", () => {
    for (const deltas of listSplits('{"plan_type":null,"a":1} account_id: None, a')) {
      expect(holdsSecret(redactLines(streamedMessage(deltas)))).toBe(false);
    }
  });

  it("finds a message about the usage limit", () => {
    const message = "You've hit your usage limit. Upgrade to Pro or try again at 3:05 PM.";

    expect(holdsSecret(receivedLine({ error: { message } }))).toBe(true);
  });

  it("finds an unredacted e-mail address", () => {
    expect(holdsSecret(receivedLine({ text: MADE_UP_EMAIL }))).toBe(true);
  });

  it("takes a line that is not JSON for a secret", () => {
    expect(holdsSecret(`${receivedLine({})}{"text":"cut`)).toBe(true);
  });

  it("reads an indented document, and the deltas it holds", () => {
    const deltas = ["jane.doe@exam", "ple.org"].map((delta) => ({
      method: "item/agentMessage/delta",
      params: { ...PLACE, delta },
    }));

    expect(holdsSecret(JSON.stringify([{ name: "turn", detail: deltas }], null, 2))).toBe(true);
    expect(holdsSecret(JSON.stringify([{ detail: MADE_UP_EMAIL }], null, 2))).toBe(true);
    expect(holdsSecret(JSON.stringify([{ detail: "nothing" }], null, 2))).toBe(false);
  });

  it("passes a redacted file, with a secret masked whole in one delta", () => {
    const transcript = redactLines(
      [
        receivedLine({ account: { type: "chatgpt", email: MADE_UP_EMAIL, planType: "pro" } }),
        receivedLine({ rateLimitsByLimitId: { codex: { usedPercent: 93 } } }),
        streamedMessage(["it is ", `see ${MADE_UP_EMAIL}, or`, " /home/node/a", " then"]),
      ].join(""),
    );

    expect(transcript).toContain("see <redacted>, or");
    expect(holdsSecret(transcript)).toBe(false);
  });

  it("passes the container user's home cut over two deltas, but not another one", () => {
    expect(holdsSecret(redactLines(streamedMessage(["in /home/no", "de/work"])))).toBe(false);
    expect(holdsSecret(redactLines(streamedMessage(["in /home/no", "rah/work"])))).toBe(true);
  });

  it("passes the container user's home at the end of a sentence streamed in two deltas", () => {
    expect(holdsSecret(streamedMessage(["in /home/node", "."]))).toBe(false);
    expect(holdsSecret(streamedMessage(["in /home/node", ".bak"]))).toBe(true);
  });

  it("passes an empty file", () => {
    expect(holdsSecret("")).toBe(false);
  });
});
