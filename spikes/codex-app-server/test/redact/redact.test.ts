import { describe, expect, it } from "vitest";

import { redact } from "../../redact.ts";
import {
  MADE_UP_EMAIL,
  MADE_UP_JWT,
  MADE_UP_KEY,
  MADE_UP_REFRESH_TOKEN,
  receivedLine,
} from "../helpers.ts";

const MASK = "<redacted>";

/** A made-up account id. */
const ACCOUNT_ID = "0b0c8a1e-0000-4000-8000-000000000000";

/** Another one, for the lists. */
const OTHER_ID = "1c1d9b2f-0000-4000-8000-000000000001";

/** A made-up token of no known form, built at run time like those of the helpers. */
const OPAQUE_TOKEN = ["mAdE", "uP0123", "opaque.token~x+y/z="].join("");

/** A made-up device code. */
const DEVICE_CODE = ["MADE", "UPCOD"].join("-");

/** The length of the lines on which redact() must stay fast, and how long it may take. */
const LONG_LINE = 500_000;
const LONG_LINE_TIMEOUT_MS = 3_000;

describe("redact", () => {
  it.each([
    "access_token",
    "refresh_token",
    "id_token",
    "accessToken",
    "refreshToken",
    "idToken",
    "authToken",
    "sessionToken",
    "authBearerToken",
    "apiKey",
    "api_key",
    "OPENAI_API_KEY",
    "secretAccessKey",
    "accessKeyId",
    "email",
    "userId",
    "user_id",
    "accountId",
    "account_uuid",
    "chatgptAccountId",
    "chatgpt_account_id",
    "previousAccountId",
    "selectedWorkspaceAccountId",
    "creatorAccountUserId",
    "organization",
    "organizationId",
    "orgUuid",
    "workspaceName",
    "userCode",
    "authUrl",
    "installationId",
    "chatgpt-account-id",
    "x-codex-installation-id",
    "authorization",
    "Authorization",
    "CODEX_ACCESS_TOKEN",
    "device_code",
    "deviceAuthId",
    "authorization_code",
    "code_verifier",
    "accounts",
    "account_ordering",
    "workspace_ids",
    "allowedWorkspaceIds",
    "account_uuids",
    "user_ids",
    "workspaces",
    "organizations",
    "openai-organization",
    "openai-project",
    "backendOrigin",
    "accountRoutingOverride",
  ])("masks the value of %s", (key) => {
    expect(redact({ [key]: "made-up" })).toEqual({ [key]: MASK });
  });

  it.each([
    ["a JWT", MADE_UP_JWT],
    ["a key", MADE_UP_KEY],
    ["a key after a letter", `[32m${MADE_UP_KEY}`],
    ["a short key", ["s", "k-made"].join("")],
    ["a refresh token", MADE_UP_REFRESH_TOKEN],
    ["an e-mail address", MADE_UP_EMAIL],
  ])("masks %s in any text", (_name, secret) => {
    const redacted = JSON.stringify(redact({ list: [`it is "${secret}" here`], [secret]: 1 }));

    expect(redacted).toContain(MASK);
    expect(redacted).toContain("here");
    expect(redacted).not.toContain(secret);
  });

  it("masks a secret in JSON nested in a string", () => {
    const nested = JSON.stringify({ output: JSON.stringify({ text: `\n${MADE_UP_KEY}` }) });

    expect(redact(nested)).not.toContain("MADEUP");
  });

  it("keeps the text that only looks like a secret", () => {
    const text = "task-2 of disk-usage, node_modules/.pnpm/@openai+codex@0.179.0, start_turn";

    expect(redact({ text })).toEqual({ text });
  });

  it.each([
    ["an IPv4 address", "Your IP: <b>203.0.113.77</b>, retry", "203.0.113.77"],
    ["an IPv4 address with a port", "from 203.0.113.77:443 to", "203.0.113.77"],
    ["an IPv4 address at the end of a sentence", "seen from 203.0.113.77.", "203.0.113.77"],
    ["an IPv4 address after a color", "\u001b[2m203.0.113.77\u001b[0m", "203.0.113.77"],
    ["an IPv4 address in an IPv6 one", "from ::ffff:203.0.113.77 to", "203.0.113.77"],
    ["an IPv6 address", "client 2001:db8:85a3:0:0:8a2e:370:7334, retry", "2001"],
    ["a short IPv6 address", "client [2001:db8:85a3::8a2e:370:7334]:443", "8a2e"],
    ["an IPv6 address that ends short", "client 2001:DB8::", "DB8"],
    ["an IPv6 address after a color", "\u001b[2m2001:db8::7334\u001b[0m", "7334"],
    ["an IPv6 address after an escaped newline", "it is\\n2001:db8::7334", "db8"],
    ["the ray of an error", "url: https://a.b/c, cf-ray: 9a1b2c3d4e5f6789-CDG, x", "CDG"],
    ["the ray of a page", "Cloudflare Ray ID: <strong>9a1b2c3d4e5f6789</strong>", "9a1b"],
    ["the ray of a page in JSON", '{\\"cf-ray\\":\\"9a1b2c3d4e5f6789-CDG\\"}', "CDG"],
    ["a ray without its name", "blocked (9a1b2c3d4e5f6789-CDG)", "9a1b"],
    ["the id of a request", "url: https://a.b/c, request id: req_0123456789abcdef", "0123"],
    ["the uuid of a request", "x-request-id: 1b2c3d4e-0000-4000-8000-000000000000", "1b2c"],
    ["the id of a request in a sentence", "include the request ID 1b2c3d4e5f in it", "1b2c"],
    ["an id of a request without its name", "failed (req_0123456789abcdef)", "0123"],
  ])("masks %s", (_name, text, secret) => {
    const redacted = redact(text);

    expect(redacted).toContain(MASK);
    expect(redacted).not.toContain(secret);
    expect(redact(redacted)).toBe(redacted);
  });

  it.each(["cf-ray", "CF-RAY", "x-request-id", "x-oai-request-id"])(
    "masks the header %s",
    (name) => {
      expect(redact({ [name]: "made-up" })).toEqual({ [name]: MASK });
    },
  );

  it.each([
    "codex 0.179.0, node 24.1.0 and 1.2.3-alpha.4",
    "at 00:44:34.711627 of 2026-12-23T00:44:34.711627Z",
    "ERROR codex_login::auth::manager: codex_api::endpoint::responses_websocket",
    "http://127.0.0.1:9 and 0.0.0.0:8080 and [::1]:80",
    "section 1.2.3.4.5 and 300.1.2.3",
    "the request id is missing; requestId: 12",
    "std::f64::consts and a::b",
  ])("keeps what only looks like an address or an id: %s", (text) => {
    expect(redact(text)).toBe(text);
  });

  it("keeps the id by which app-server names a request", () => {
    const message = { requestId: "item-1", id: 12 };

    expect(redact(message)).toEqual(message);
  });

  it("masks the home folders, but not the container user's", () => {
    const paths = ["/home/node/.codex", "/home/node", "/home/node2/a", "/Users/jane/a", "/root/a"];

    expect(redact(paths)).toEqual([
      "/home/node/.codex",
      "/home/node",
      `${MASK}/a`,
      `${MASK}/a`,
      `${MASK}/a`,
    ]);
  });

  it("keeps the container user's home at the end of a sentence, but masks another user's", () => {
    const text = "it is in /home/node. Not in /home/node.bak nor /home/node-2.";

    expect(redact(text)).toBe(`it is in /home/node. Not in ${MASK} nor ${MASK}`);
  });

  it("reads into an account, and masks one that is not an object", () => {
    const account = { type: "chatgpt", email: MADE_UP_EMAIL, planType: "pro", workspaceName: "J" };

    expect(redact({ account })).toEqual({
      account: { type: "chatgpt", email: MASK, planType: null, workspaceName: MASK },
    });
    expect(redact({ account: "1234" })).toEqual({ account: MASK });
  });

  it("keeps null, which tells that there is no account", () => {
    const answer = { account: null, userId: null, requiresOpenaiAuth: true };

    expect(redact(answer)).toEqual(answer);
  });

  it("writes the rate limits in the same way whatever they are: their shape tells the plan too", () => {
    const window = { usedPercent: 93, windowDurationMins: 300, resetsAt: 1812345678 };
    const full = {
      limitId: "codex",
      limitName: "Codex",
      primary: window,
      secondary: window,
      credits: { hasCredits: true, unlimited: false, balance: "12.50" },
      individualLimit: { unit: "credits", limit: "10", used: "3" },
      planType: "pro",
      rateLimitReachedType: "primary",
    };
    const empty = {
      limitId: null,
      limitName: null,
      normalModelSlug: null,
      primary: null,
      secondary: null,
      credits: null,
      individualLimit: null,
      spendControlReached: null,
      planType: null,
      rateLimitReachedType: null,
    };
    const neutral = {
      ordinaryUsageAllowed: null,
      rateLimits: empty,
      rateLimitsByLimitId: {},
      rateLimitResetCredits: null,
      rateLimitUpsell: null,
    };

    expect(
      redact({
        ordinaryUsageAllowed: true,
        rateLimits: full,
        rateLimitsByLimitId: { codex: full, codex_other: full },
        rateLimitResetCredits: { availableCount: 2, credits: [{ id: "c1", expiresAt: 5 }] },
        rateLimitUpsell: { "0123ab": "Buy more" },
      }),
    ).toEqual(neutral);
    expect(
      redact({
        ordinaryUsageAllowed: null,
        rateLimits: empty,
        rateLimitsByLimitId: null,
        rateLimitResetCredits: null,
        rateLimitUpsell: null,
      }),
    ).toEqual(neutral);
    expect(redact(neutral)).toEqual(neutral);
  });

  it.each(["rateLimitUpsell", "rate_limit_reset_credits", "credits"])(
    "writes %s as absent, also when it is a text or a list",
    (key) => {
      expect(redact({ [key]: "Buy more" })).toEqual({ [key]: null });
      expect(redact({ [key]: [{ id: "c1" }] })).toEqual({ [key]: null });
      expect(redact({ [key]: null })).toEqual({ [key]: null });
    },
  );

  it("keeps no field of the rate limits that the schema does not name", () => {
    const written = redact({ rateLimits: { "0123ab": 1, invented: 2 } });

    expect(JSON.stringify(written)).not.toMatch(/0123ab|invented/);
  });

  it.each([
    "rateLimits",
    "rate_limits",
    "rateLimitsByLimitId",
    "planType",
    "chatgptPlanType",
    "credits",
    "balance",
    "usedPercent",
    "resetsAt",
    "resets_in_seconds",
    "lifetimeTokens",
    "peakDailyTokens",
    "dailyUsageBuckets",
    "x-codex-plan-type",
    "x-codex-primary-used-percent",
    "x-codex-primary-reset-at",
  ])("writes %s in the same way whatever it holds, even nothing", (key) => {
    const absent = redact({ [key]: null });

    for (const value of ["pro", "93", 93, true, [], [{ tokens: 12 }], {}, { tokens: 12 }]) {
      expect(redact({ [key]: value })).toEqual(absent);
    }
    expect(redact(absent)).toEqual(absent);
  });

  it("writes the use of each day as an empty list, and a plan as absent", () => {
    expect(redact({ dailyUsageBuckets: [{ tokens: 12 }], planType: "pro" })).toEqual({
      dailyUsageBuckets: [],
      planType: null,
    });
  });

  it.each([
    "moderation",
    "workspaceName",
    "workspace_name",
    "availableAccessPrograms",
    "availabilityNux",
    "daybreakEnabled",
    "daybreakProgramPropagationEnrolled",
  ])("masks %s in the same way when it is absent: it is about the owner", (key) => {
    for (const value of [null, false, "Acme", { invented: ["one", "two"] }]) {
      expect(redact({ [key]: value })).toEqual({ [key]: MASK });
    }
  });

  it("masks what OpenAI's moderation says of a prompt, and only that metadata", () => {
    const place = { threadId: "thread-1", turnId: "turn-1" };
    const metadata = { invented: ["one", "two"] };
    const message = { method: "turn/moderationMetadata", params: { ...place, metadata } };
    const masked = { ...message, params: { ...place, metadata: MASK } };

    expect(redact({ direction: "received", message })).toEqual({
      direction: "received",
      message: masked,
    });
    expect(redact(masked)).toEqual(masked);
    expect(redact({ method: "turn/started", params: { metadata } })).toEqual({
      method: "turn/started",
      params: { metadata },
    });
  });

  it.each([
    "You've hit your usage limit. Upgrade to Pro or try again at 3:05 PM.",
    "You’ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at 3:05 PM.",
    "You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 24th, 2026 3:05 PM.",
    "You’ve hit your usage limit for codex-other. Try again later.",
    "You’ve hit your usage limit. To get more access now, send a request to your admin",
    "You've reached your usage limit. Increase your limits to continue using codex.",
    "You've reached your workspace credit limit",
    "You've reached your spend limit. Contact your administrator for more access.",
    "You're out of credits.",
    "Your workspace is out of credits. Ask your workspace owner to refill in order to continue.",
    "You hit your spend cap set in your workspace. Increase your spend cap to continue.",
    "You hit your spend cap set by the owner of your workspace. Ask an owner to increase your spend cap to continue.",
    "Project Made Up has reached its spend limit.",
    "Your included usage is exhausted. Choose an option below to continue.",
    "Usage limit reached",
    "Quota exceeded. Check your plan and billing details.",
    "To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus.",
  ])("masks the message: %s", (message) => {
    const error = { message, codexErrorInfo: "usageLimitExceeded", additionalDetails: message };

    expect(redact({ error })).toEqual({
      error: { message: MASK, codexErrorInfo: "usageLimitExceeded", additionalDetails: MASK },
    });
    expect(redact(`{"message":"${message}","code":1}`)).toBe(`{"message":"${MASK}","code":1}`);
  });

  it("keeps the texts that only speak of limits", () => {
    const text =
      "It is more efficient, so your usage limits go further. Goal hit usage limits. " +
      "Retry limit reached: try again later. Upgrade to Prettier 4.";

    expect(redact(text)).toBe(text);
  });

  it("masks the values of the subscription and the account in JSON held by a text", () => {
    const body = {
      error: {
        type: "usage_limit_reached",
        plan_type: "plus",
        resets_at: 1812345678,
        resets_in_seconds: 60,
        used_percent: 93.5,
        has_credits: true,
        balance: "12.50",
        eligible: null,
      },
      account_id: "0b0c8a1e-0000-4000-8000-000000000000",
      user_id: "user-1",
      refresh_token: 'made "up',
      session: "kept",
    };
    const masked = {
      error: {
        type: "usage_limit_reached",
        plan_type: MASK,
        resets_at: MASK,
        resets_in_seconds: MASK,
        used_percent: MASK,
        has_credits: MASK,
        balance: MASK,
        eligible: null,
      },
      account_id: MASK,
      user_id: MASK,
      refresh_token: MASK,
      session: "kept",
    };

    expect(redact(`status 429: ${JSON.stringify(body)} end`)).toBe(
      `status 429: ${JSON.stringify(masked)} end`,
    );
    expect(redact(JSON.stringify(body, null, 2))).toBe(JSON.stringify(masked, null, 2));
    expect(redact(JSON.stringify(JSON.stringify(body)))).toBe(
      JSON.stringify(JSON.stringify(masked)),
    );
  });

  it("masks a value that the end of the text cuts", () => {
    expect(redact('{"plan_type":"pl')).toBe(`{"plan_type":"${MASK}`);
    expect(redact('{"resets_at": 18123')).toBe(`{"resets_at": "${MASK}`);
  });

  it("keeps the ids of threads, turns and items, the token usage and the prompts", () => {
    const message = {
      method: "thread/tokenUsage/updated",
      params: {
        threadId: "0b0c8a1e-0000-7000-8000-000000000000",
        turnId: "0b0c8a1e-0000-7000-8000-000000000001",
        itemId: "item-1",
        tokenUsage: { total: { totalTokens: 12, inputTokens: 10 }, modelContextWindow: 1000 },
        text: "Create hello.txt",
        exitCode: null,
        isBlocking: true,
      },
    };

    expect(redact(message)).toEqual(message);
  });

  it("leaves the original object unchanged", () => {
    const original = { account: { email: MADE_UP_EMAIL }, texts: [MADE_UP_JWT] };
    const copy = structuredClone(original);

    redact(original);

    expect(original).toEqual(copy);
  });

  it.each([
    // Headers.
    [`chatgpt-account-id: ${ACCOUNT_ID}`, `chatgpt-account-id: ${MASK}`],
    [
      `x-codex-installation-id: ${ACCOUNT_ID}\nhost: a`,
      `x-codex-installation-id: ${MASK}\nhost: a`,
    ],
    ["openai-organization: org-made", `openai-organization: ${MASK}`],
    ["x-codex-plan-type: pro", `x-codex-plan-type: ${MASK}`],
    ["x-codex-primary-window-minutes: 300", `x-codex-primary-window-minutes: ${MASK}`],
    ["x-codex-credits-balance: 12.50", `x-codex-credits-balance: ${MASK}`],
    [`Authorization: Bearer ${OPAQUE_TOKEN}`, `Authorization: ${MASK}`],
    [`curl -H 'Authorization: Basic bWFkZQ==' -v`, `curl -H 'Authorization: ${MASK}' -v`],
    [`sent Bearer ${OPAQUE_TOKEN} there`, `sent Bearer ${MASK} there`],
    [`\u001b[2mBearer ${OPAQUE_TOKEN}`, `\u001b[2mBearer ${MASK}`],
    [
      String.raw`"a\nchatgpt-account-id: ${ACCOUNT_ID}\nBearer ${ACCOUNT_ID}\n"`,
      String.raw`"a\nchatgpt-account-id: ${MASK}\nBearer ${MASK}\n"`,
    ],
    // Logs.
    [`url=wss://a, account_id=${ACCOUNT_ID}, has=1`, `url=wss://a, account_id=${MASK}, has=1`],
    [`{account_id="${ACCOUNT_ID}"}`, `{account_id="${MASK}"}`],
    ["window_minutes=300 plan_type=plus", `window_minutes=${MASK} plan_type=${MASK}`],
    ["workspace_name=Jane Doe's team, id=2", `workspace_name=${MASK}, id=2`],
    [
      `\u001b[3maccount_id\u001b[0m\u001b[2m=\u001b[0m${ACCOUNT_ID}\u001b[0m end`,
      `\u001b[3maccount_id\u001b[0m\u001b[2m=\u001b[0m${MASK}\u001b[0m end`,
    ],
    // What Rust prints for debugging.
    [`Auth { account_id: Some("${ACCOUNT_ID}") }`, `Auth { account_id: Some("${MASK}") }`],
    ["plan_type: Some(Plus), a: 1", `plan_type: Some(${MASK}), a: 1`],
    ["plan_type: Some(Known(Plus)), a: 1", `plan_type: Some(Known(${MASK})), a: 1`],
    ['email: Some("jane")', `email: Some("${MASK}")`],
    [`user_id: Some(\n    "user-1",\n)`, `user_id: Some(\n    "${MASK}",\n)`],
    [String.raw`"account_id: Some(\"made \\\"up\")"`, String.raw`"account_id: Some(\"${MASK}\")"`],
    [`"chatgpt-account-id": Some("${ACCOUNT_ID}")`, `"chatgpt-account-id": Some("${MASK}")`],
    [
      "primary: Some(RateLimitWindow { used_percent: 9.5, window_minutes: Some(300) })",
      `primary: Some(RateLimitWindow { used_percent: ${MASK}, window_minutes: Some(${MASK}) })`,
    ],
    [
      'rate_limits: Snapshot { credits: Some(Credits { has_credits: true, balance: Some("1") }) }',
      `rate_limits: Snapshot { credits: Some(Credits { has_credits: ${MASK}, balance: Some("${MASK}") }) }`,
    ],
    ["plan_type: Plus { a", `plan_type: ${MASK} { a`],
    ["account_id=Made0up1(a", `account_id=${MASK}(a`],
    // A key whose quotes do not match, as when it follows a backslash.
    [String.raw`a\"user_id":"user-1" b`, String.raw`a\"user_id":"${MASK}" b`],
    // Paths and addresses.
    [`https://a.example/accounts/${ACCOUNT_ID}/x`, `https://a.example/accounts/${MASK}/x`],
    [`GET /a?account_id=${ACCOUNT_ID}&b=1`, `GET /a?account_id=${MASK}&b=1`],
    [
      "http://localhost:1455/auth/callback?code=ac_1&x=2",
      `http://localhost:1455/auth/callback?code=${MASK}&x=2`,
    ],
    [
      `https://a.example/device?user_code=${DEVICE_CODE} then`,
      `https://a.example/device?user_code=${MASK} then`,
    ],
    ["auth_url=https://a.example/?a=1&state=2 then", `auth_url=${MASK} then`],
    ["in organization org-made0up1made0up1 on", `in organization ${MASK} on`],
    [`account ${ACCOUNT_ID} is not allowed`, `account ${MASK} is not allowed`],
    [`workspace_id ${ACCOUNT_ID} a`, `workspace_id ${MASK} a`],
    [`use workspace(s) "${ACCOUNT_ID}", b`, `use workspace(s) "${MASK}", b`],
    [`allowed workspaces: ${ACCOUNT_ID}, ${ACCOUNT_ID} only`, `allowed workspaces: ${MASK} only`],
    [`they belong to ${ACCOUNT_ID}.`, `they belong to ${MASK}.`],
    [`workspace id(s) ${ACCOUNT_ID} a`, `workspace id(s) ${MASK} a`],
    [`account/${ACCOUNT_ID}/x`, `account/${MASK}/x`],
    [`https://a.example/account/${ACCOUNT_ID}?b=1`, `https://a.example/account/${MASK}?b=1`],
    // A list whose ids have quotes.
    [`workspaces ["${ACCOUNT_ID}", "${OTHER_ID}"] only`, `workspaces ["${MASK}"] only`],
    [`accounts '${ACCOUNT_ID}', '${OTHER_ID}' or '${ACCOUNT_ID}'.`, `accounts '${MASK}'.`],
    [`workspace_ids="${ACCOUNT_ID}","${OTHER_ID}" a`, `workspace_ids="${MASK}" a`],
    [
      String.raw`"use workspaces [\"${ACCOUNT_ID}\",\n  \"${OTHER_ID}\"] only"`,
      String.raw`"use workspaces [\"${MASK}\"] only"`,
    ],
    [`workspace_ids: ["${ACCOUNT_ID}", "${OTHER_ID}"], a: 1`, `workspace_ids: [${MASK}], a: 1`],
    [`account_ids: Some(["${ACCOUNT_ID}", "b"]), a`, `account_ids: Some([${MASK}]), a`],
    [
      JSON.stringify({ workspaces: [ACCOUNT_ID, OTHER_ID], a: 1 }),
      `{"workspaces":[${MASK}],"a":1}`,
    ],
    [
      JSON.stringify(JSON.stringify({ workspace_ids: [ACCOUNT_ID, OTHER_ID], a: 1 })),
      String.raw`"{\"workspace_ids\":[${MASK}],\"a\":1}"`,
    ],
    ["a?hint=jo.made%2Bup%40mail.example.org&b=1", `a?hint=${MASK}&b=1`],
    // The list of the accounts.
    [
      `{"accounts":[{"id":"${ACCOUNT_ID}","name":"Jane ] \\" Doe"}],"a":[1]}`,
      `{"accounts":[${MASK}],"a":[1]}`,
    ],
    [
      JSON.stringify(JSON.stringify({ accounts: { [ACCOUNT_ID]: { name: 'J "] D' } }, a: 1 })),
      String.raw`"{\"accounts\":{${MASK}},\"a\":1}"`,
    ],
    [
      String.raw`["{\"accounts\":[{\"name\":\"Ja","kept"]`,
      String.raw`["{\"accounts\":[${MASK}","kept"]`,
    ],
    [`accounts: [Account { name: "Jane" }], a: 1`, `accounts: [${MASK}], a: 1`],
    // Tokens and codes.
    [["see r", "t_", "MADEUP7".repeat(4)].join(""), `see ${MASK}`],
    [
      `2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n   \u001b[94m${DEVICE_CODE}\u001b[0m\n`,
      `2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n   \u001b[94m${MASK}\u001b[0m\n`,
    ],
    [["device code: MAD", "UP2"].join(""), `device code: ${MASK}`],
    // The limits, as Codex warns about them.
    ["Heads up, you have less than 25% of your 5h limit left. Run /status", MASK],
    ["Only less than 5% of your monthly spend limit left", `Only ${MASK}`],
  ])("masks the values written without the quotes of JSON: %j", (text, expected) => {
    expect(redact(text)).toBe(expected);
    expect(redact(expected)).toBe(expected);
  });

  it.each([
    "account: Some(Chatgpt { ",
    "account_id: None, plan_type: null, email: Some(None)",
    "The account: it is read by its email: the owner's. Your organization: none.",
    'model: gpt-6.3-astra, type="agentMessage", codexErrorInfo: usageLimitExceeded',
    "total_tokens=12, input_tokens: 10, model_context_window: 1000",
    "account.type is chatgpt; cat /home/node/.codex/config.toml; tokens: 3",
    "GET /wham/accounts/check, /accounts/switch-workspace-token",
    "using ChatGPT bearer auth for this session, or a Bearer token",
    "the device code is in the READ-ONLY sandbox; start_turn, rt_sigprocmask",
    "less than 25% of your files",
    "thread 0b0c8a1e-0000-7000-8000-000000000000, turn 0b0c8a1e-0000-7000-8000-000000000001",
    "the workspaces: see /home/node/workspace/0b0c8a1e-0000-7000-8000-000000000000",
    "account/rateLimits/read, account/read; the workspace ids: none",
    'threads ["0b0c8a1e-0000-7000-8000-000000000000", "0b0c8a1e-0000-7000-8000-000000000001"]',
    "the accounts: see registry/%40openai%2Fcodex, codex%400.179.0",
    '{"workspace_name": {"a": 1}, "organization": ["b"]}',
  ])("keeps the ordinary text: %s", (text) => {
    expect(redact(text)).toBe(text);
  });

  it("ends a quoted value at a raw newline, so that it does not swallow the next line", () => {
    expect(redact('{"plan_type":"pl\n"model":"kept"}')).toBe(
      `{"plan_type":"${MASK}\n"model":"kept"}`,
    );
  });

  it("ends a value that finishes with a backslash at its own quote, however deep it is", () => {
    let text = JSON.stringify({ workspace_name: "made up\\", model: "kept" });
    let masked = JSON.stringify({ workspace_name: MASK, model: "kept" });
    for (let depth = 0; depth < 3; depth += 1) {
      expect(redact(text)).toBe(masked);
      text = JSON.stringify(text);
      masked = JSON.stringify(masked);
    }
  });

  it("ends an unclosed value where the text that holds it ends", () => {
    expect(redact(String.raw`["{\"plan_type\":\"pl","kept"]`)).toBe(
      String.raw`["{\"plan_type\":\"${MASK}","kept"]`,
    );
  });

  it.each([
    "a",
    "-",
    "\\",
    '"',
    " ",
    "1",
    "A",
    "credit",
    "credit_",
    "account_id",
    "account_id:",
    "account_id=\\",
    'account_id="\\',
    "account_id: Some(",
    '"accounts":[',
    '"accounts":[\\',
    "account 0b0c8a1e-",
    "0b0c8a1e-0000-4000-8000-000000000000, ",
    'workspaces ["0b0c8a1e","',
    "account 0b0c8a1e \\n",
    "workspace id(",
    'workspace_ids: ["',
    "account/",
    "account/a",
    "a%40",
    "bearer ",
    "/accounts/a",
    "eyJ",
    "rt_",
    "a@",
    "a.",
    "one-time code ",
    "ABCD-EFGH ",
    "less than 5% of your ",
    "\u001b[0m",
    "https://",
  ])(
    "stays fast on a long line of %j",
    (piece) => {
      const line = piece.repeat(Math.ceil(LONG_LINE / piece.length));

      expect(redact(`${line}!`)).toBeTypeOf("string");
      expect(redact(`"account_id":"${line}`)).toBeTypeOf("string");
    },
    LONG_LINE_TIMEOUT_MS,
  );

  it("changes nothing more in what it already redacted", () => {
    const message: unknown = JSON.parse(
      receivedLine({
        text: `${MADE_UP_EMAIL} ${MADE_UP_JWT} ${MADE_UP_KEY} /Users/jane/work`,
        error: `You've hit your usage limit. {"plan_type":"plus","resets_at":18,"user_id":"a`,
        rateLimitsByLimitId: { codex: { usedPercent: 9 } },
        userId: "1",
      }),
    );
    const once = redact(message);

    expect(redact(once)).toEqual(once);
  });
});
