/** What replaces the Claude token, and anything shaped like an Anthropic key. */
const TOKEN_PLACEHOLDER = "<token>";

/** What replaces an e-mail address. */
const EMAIL_PLACEHOLDER = "<email>";

/** What replaces a user's home folder. */
const HOME_PLACEHOLDER = "<home>";

/** What replaces the value of an account or organization field. */
const ACCOUNT_PLACEHOLDER = "<redacted>";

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
      if (!isAccountField) {
        redactedItem = redactValue(item, token);
      }
      return [redactText(key, token), redactedItem];
    });
    redacted = Object.fromEntries(entries);
  }
  return redacted;
}

/**
 * Removes from one JSON line what must not be committed: the token, e-mails, home paths and account
 * ids. It reads the decoded values, so that no JSON escaping can hide the token.
 */
export function redact(line: string, token: string | undefined): string {
  const message: unknown = JSON.parse(line);
  return JSON.stringify(redactValue(message, token));
}
