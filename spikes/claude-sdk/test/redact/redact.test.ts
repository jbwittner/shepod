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

  it("replaces the values of rate limits, keeping their shape and types", () => {
    const redacted = redactMessage({
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed_warning",
        resetsAt: 1812345678,
        rateLimitType: "seven_day",
        utilization: 0.93,
        overageStatus: "allowed",
        overageDisabledReason: "org_level_disabled",
        isUsingOverage: true,
        unifiedWindows: {
          five_hour: { utilization: 0.12, resetsAt: 1812345678, status: "rejected" },
        },
        usageScopes: {
          others: {
            fedcba987654: { utilization: 0.7, resets_at: 1812345678, at_limit: true },
            abcdefabcdef: { utilization: 0.8, resets_at: 1812345679, at_limit: true },
          },
        },
      },
    });

    const scope = { utilization: 0.5, resets_at: 1700000000, at_limit: false };
    expect(redacted).toEqual({
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed",
        resetsAt: 1700000000,
        rateLimitType: "five_hour",
        utilization: 0.5,
        overageStatus: "rejected",
        overageDisabledReason: "out_of_credits",
        isUsingOverage: false,
        unifiedWindows: {
          five_hour: { utilization: 0.5, resetsAt: 1700000000, status: "allowed" },
        },
        usageScopes: { others: { "made-up-id-1": scope, "made-up-id-2": scope } },
      },
    });
  });

  it("replaces the fields of rate limits that it does not know, and keys that look like ids", () => {
    const info = { plan: "max", seats: 12, pooled: true, gone: null, ids: ["a1"], "0123ab": "x" };

    expect(redactMessage({ rate_limit_info: info })).toEqual({
      rate_limit_info: {
        plan: "made-up",
        seats: 0,
        pooled: false,
        gone: null,
        ids: ["made-up"],
        "made-up-id-6": "made-up",
      },
    });
  });

  it("neutralizes the rate limits of an already redacted recording, and keeps the rest", () => {
    const written = {
      type: "rate_limit_event",
      cwd: "<home>/work",
      account: "<redacted>",
      text: "<email> <token>",
      rate_limit_info: { utilization: 0.93, usageScopes: { others: { "9f": { at_limit: true } } } },
    };

    expect(redactMessage(written, undefined)).toEqual({
      ...written,
      rate_limit_info: {
        utilization: 0.5,
        usageScopes: { others: { "made-up-id-1": { at_limit: false } } },
      },
    });
  });

  it("changes nothing more in a line it already redacted", () => {
    const line = JSON.stringify({
      result: "jane@example.org in /home/jane",
      rate_limit_info: {
        status: "rejected",
        usageScopes: { others: { "9f": { at_limit: true } } },
      },
    });
    const once = redact(line, undefined);

    expect(once).not.toBe(line);
    expect(redact(once, undefined)).toBe(once);
  });
});
