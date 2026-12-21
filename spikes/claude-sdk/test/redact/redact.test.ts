import { describe, expect, it } from "vitest";

import { redact } from "../../redact.ts";

/** A made-up token, holding the characters that JSON escapes or may escape. */
const TOKEN = 'made-up/token"with\\escapes';

/** Redacts a message and reads the result back. */
function redactMessage(message: unknown, token: string | undefined = TOKEN): unknown {
  return JSON.parse(redact(JSON.stringify(message), token));
}

describe("redact", () => {
  it("replaces the token in any string", () => {
    const redacted = redactMessage({ result: `the token is ${TOKEN}.` });

    expect(redacted).toEqual({ result: "the token is <token>." });
  });

  it("replaces a token that only JSON escaping splits", () => {
    const unicodeEscaped = TOKEN.replace("-", "\\u002d").replace("/", "\\/");
    const line = `{"result":"${unicodeEscaped.replace('"', '\\"').replace("\\escapes", "\\\\escapes")}"}`;

    expect(JSON.parse(line)).toEqual({ result: TOKEN });
    expect(JSON.parse(redact(line, TOKEN))).toEqual({ result: "<token>" });
  });

  it("replaces the token in JSON nested in a string", () => {
    const nested = JSON.stringify({ output: JSON.stringify({ value: TOKEN }) });
    const redacted = redact(JSON.stringify({ content: nested }), TOKEN);

    expect(redacted).not.toContain("made-up");
  });

  it("replaces the token in keys", () => {
    expect(redactMessage({ [TOKEN]: 1 })).toEqual({ "<token>": 1 });
  });

  it("replaces anything shaped like an Anthropic key, without knowing the token", () => {
    const redacted = redactMessage({ result: "sk-ant-oat01-made_up-value end" }, undefined);

    expect(redacted).toEqual({ result: "<token> end" });
  });

  it("replaces e-mail addresses", () => {
    const redacted = redactMessage({ text: "write to jane.doe+x@example.co.uk now" });

    expect(redacted).toEqual({ text: "write to <email> now" });
  });

  it("replaces home paths, and keeps what follows them", () => {
    const redacted = redactMessage({
      paths: ["/home/node/.claude/a.json", "/Users/jane/work", "/root/x"],
    });

    expect(redacted).toEqual({ paths: ["<home>/.claude/a.json", "<home>/work", "<home>/x"] });
  });

  it("replaces account and organization values by their key", () => {
    const redacted = redactMessage({
      account: { uuid: "1234" },
      account_uuid: "1234",
      organization: "Jane's Organization",
      organizationId: "5678",
      orgUuid: "5678",
      user_id: "9",
      email: "jane",
    });

    expect(redacted).toEqual({
      account: "<redacted>",
      account_uuid: "<redacted>",
      organization: "<redacted>",
      organizationId: "<redacted>",
      orgUuid: "<redacted>",
      user_id: "<redacted>",
      email: "<redacted>",
    });
  });

  it("keeps the identifiers of sessions, messages and tools, and the values that are not strings", () => {
    const message = {
      session_id: "0b0c8a1e-0000-4000-8000-000000000000",
      uuid: "0b0c8a1e-0000-4000-8000-000000000001",
      tool_use_id: "toolu_01",
      user_message_uuid: "0b0c8a1e-0000-4000-8000-000000000002",
      is_error: true,
      num_turns: 1,
      stop_reason: null,
      killed: { user: 0 },
    };

    expect(redactMessage(message)).toEqual(message);
  });

  it("ignores an empty token", () => {
    expect(redactMessage({ result: "invalid" }, "")).toEqual({ result: "invalid" });
  });
});
