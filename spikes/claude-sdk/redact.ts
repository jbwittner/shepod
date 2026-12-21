/** What replaces the Claude token, and anything shaped like an Anthropic key. */
export const TOKEN_PLACEHOLDER = "<token>";

/** What replaces an e-mail address. */
export const EMAIL_PLACEHOLDER = "<email>";

/** What replaces a user's home folder. */
export const HOME_PLACEHOLDER = "<home>";

/** What replaces the value of an account or organization field. */
const ACCOUNT_PLACEHOLDER = "<redacted>";

/** The field of a rate_limit_event that holds the state of the owner's subscription. */
const RATE_LIMIT_KEY = "rate_limit_info";

/** The field of the rate limits whose own keys are ids. */
const ID_KEYED_FIELD = "others";

/** A key that reads as a field's name; anything else may be an id. */
const FIELD_NAME = /^[A-Za-z_]+$/;

/** The made-up text of each known field of the rate limits. */
const MADE_UP_TEXTS: Partial<Record<string, string>> = {
  status: "allowed",
  rateLimitType: "five_hour",
  overageStatus: "rejected",
  overageDisabledReason: "out_of_credits",
  limitScope: "group_pool",
  errorCode: "credits_required",
};

/** What replaces any other text of the rate limits, and the start of what replaces an id. */
const MADE_UP_TEXT = "made-up";

/** A field of the rate limits that holds a reset time, and the time that replaces it. */
const RESET_TIME_KEY = /resets_?at$/i;
const MADE_UP_TIME = 1_700_000_000;

/** A field of the rate limits that holds a share, and the share that replaces it. */
const SHARE_KEY = /utilization|threshold/i;
const MADE_UP_SHARE = 0.5;

/** How many times JSON may be nested in a string, as a tool result holding a JSON file. */
const MAX_JSON_NESTING = 3;

/** An Anthropic API key or OAuth token. */
const ANTHROPIC_KEY = /sk-ant-[\w-]+/g;

/** An e-mail address. */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** The home folder of a user, on Linux or macOS. */
const HOME_PATH = /\/(?:home\/[\w.-]+|Users\/[\w.-]+|root\b)/g;

/** Names of the fields that identify a person, an account or an organization. */
const ACCOUNT_KEY =
  /^(?:email|(?:account|organization|org)(?:_?(?:id|uuid|name))?|user_?(?:id|uuid|name))$/i;

/** Lists the forms the token takes in JSON nested in strings, the most escaped first. */
function listTokenForms(token: string): string[] {
  const forms: string[] = [];
  let form = token;
  for (let level = 0; level <= MAX_JSON_NESTING; level += 1) {
    forms.unshift(form);
    form = JSON.stringify(form).slice(1, -1);
  }
  return forms;
}

/** Replaces what identifies the owner in one string, the given token included. */
function redactText(text: string, token: string | undefined): string {
  let redacted = text;
  const hasToken = token !== undefined && token !== "";
  if (hasToken) {
    for (const form of listTokenForms(token)) {
      redacted = redacted.replaceAll(form, TOKEN_PLACEHOLDER);
    }
  }
  redacted = redacted.replace(ANTHROPIC_KEY, TOKEN_PLACEHOLDER);
  redacted = redacted.replace(EMAIL, EMAIL_PLACEHOLDER);
  return redacted.replace(HOME_PATH, HOME_PLACEHOLDER);
}

/** Replaces every value of the rate limits by a made-up one of its type; the key says which. */
function neutralize(value: unknown, key: string): unknown {
  let neutral = value;
  if (typeof value === "string") {
    neutral = MADE_UP_TEXTS[key] ?? MADE_UP_TEXT;
  } else if (typeof value === "number") {
    if (RESET_TIME_KEY.test(key)) {
      neutral = MADE_UP_TIME;
    } else if (SHARE_KEY.test(key)) {
      neutral = MADE_UP_SHARE;
    } else {
      neutral = 0;
    }
  } else if (typeof value === "boolean") {
    neutral = false;
  } else if (Array.isArray(value)) {
    neutral = value.map((item) => neutralize(item, key));
  } else if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).map(([name, item]: [string, unknown], index) => {
      let writtenName = name;
      const isId = key === ID_KEYED_FIELD || !FIELD_NAME.test(name);
      if (isId) {
        writtenName = `${MADE_UP_TEXT}-id-${index + 1}`;
      }
      return [writtenName, neutralize(item, name)];
    });
    neutral = Object.fromEntries(entries);
  }
  return neutral;
}

/** Redacts every key and string of a parsed JSON value. */
function redactValue(value: unknown, token: string | undefined): unknown {
  let redacted = value;
  if (typeof value === "string") {
    redacted = redactText(value, token);
  } else if (Array.isArray(value)) {
    redacted = value.map((item) => redactValue(item, token));
  } else if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).map(([key, item]: [string, unknown]) => {
      const isAccountField = ACCOUNT_KEY.test(key) && item !== null;
      let redactedItem: unknown = ACCOUNT_PLACEHOLDER;
      if (key === RATE_LIMIT_KEY) {
        redactedItem = neutralize(item, key);
      } else if (!isAccountField) {
        redactedItem = redactValue(item, token);
      }
      return [redactText(key, token), redactedItem];
    });
    redacted = Object.fromEntries(entries);
  }
  return redacted;
}

/**
 * Removes from one JSON line what must not be committed: the token, e-mails, home paths, account ids
 * and rate limits. It reads the decoded values, so that no JSON escaping can hide the token.
 */
export function redact(line: string, token: string | undefined): string {
  const message: unknown = JSON.parse(line);
  return JSON.stringify(redactValue(message, token));
}
