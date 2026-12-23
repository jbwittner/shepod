/** What replaces a secret, in place of a field's value or inside a text. */
export const PLACEHOLDER = "<redacted>";

/** What may stand before or after the meaningful part of a name; bounded, to stay fast. */
const ANY = "[\\w-]{0,40}";

/** The names of the fields whose value lets someone log in; "-" may stand for "_", as in headers. */
const LOGIN_NAMES =
  `(?:${ANY}[_-])?(?:access|refresh|id|auth|session|auth[_-]?bearer)[_-]?token|` +
  `(?:${ANY}[_-])?api[_-]?key|secret[_-]?access[_-]?key|access[_-]?key[_-]?id|` +
  "(?:user|device|authorization)[_-]?code|device[_-]?auth[_-]?id|code[_-]?verifier|" +
  "auth[_-]?url|(?:proxy-)?authorization";

/** The headers that name one exchange with the servers; the ray also tells the region. */
const EXCHANGE_NAMES = "cf[_-]ray|x-(?:[a-z]{1,20}-)?request-id";

/** The names that identify a person, an account, a workspace, an organization or an installation. */
const ACCOUNT_NAMES =
  `email|accounts?|account[_-]?ordering|${ANY}installation[_-]?id|user[_-]?(?:id|uuid|name)|` +
  "(?:organization|(?<!\\.)org)(?:[_-]?(?:id|uuid|name))?|openai[_-](?:organization|project)|" +
  `${ANY}(?:account|workspace)[_-]?(?:user[_-]?)?(?:id|uuid|name)|` +
  `backend[_-]?origin|${ANY}account[_-]?routing[_-]?override`;

/** The names of a list of them: in a text, only a list or an object is masked as a whole. */
const LIST_NAMES =
  `${ANY}(?:account|workspace|organization|user)[_-]?(?:ids|uuids|names)|` +
  `${ANY}(?:workspaces|organizations)`;

/** The names of what tells the state of the owner's subscription: limits, plan, credits and use. */
const SUBSCRIPTION_NAMES =
  `${ANY}(?:rate[_-]?limit|plan[_-]?type|credit|estimated[_-]?usage|` +
  `(?:used|remaining)[_-]?percent)${ANY}|` +
  `${ANY}(?:resets?[_-]?(?:at|(?:in|after)[_-]?seconds)|limit[_-]?(?:id|name))|` +
  `${ANY}window[_-]?(?:duration[_-]?)?min(?:ute)?s|${ANY}(?:active[_-]?limit|promo[_-]?message)|` +
  "ordinary[_-]?usage[_-]?allowed|spend[_-]?control[_-]?reached|individual[_-]?limit|" +
  "balance|lifetime[_-]?tokens|peak[_-]?daily[_-]?tokens|daily[_-]?usage[_-]?buckets";

/** A field whose value is masked. */
const MASKED_KEY = new RegExp(
  `^(?:${LOGIN_NAMES}|${EXCHANGE_NAMES}|${ACCOUNT_NAMES}|${LIST_NAMES})$`,
  "i",
);

/** A field whose value is replaced by what neutralize() gives. */
const SUBSCRIPTION_KEY = new RegExp(`^(?:${SUBSCRIPTION_NAMES})$`, "i");

/** The names that ordinary sentences also use before a colon. */
const COMMON_NAME = /^(?:email|accounts?|org|organization|credits?|balance)$/i;

/** An unquoted value that no sentence has there: an id, a number or a boolean. */
const STATE_VALUE = /\d|^(?:true|false)$/;

/** The fields whose unquoted value may hold spaces. */
const NAME_FIELD = /name$/i;
const AUTHORIZATION_FIELD = /authorization$/i;

/** The names of the fields found in a text. */
const TEXT_NAMES = `${LOGIN_NAMES}|${EXCHANGE_NAMES}|${ACCOUNT_NAMES}|${LIST_NAMES}|${SUBSCRIPTION_NAMES}`;

/** The start of an escape code of a terminal, and the codes that a log puts around a field. */
const ESCAPE = "\\u001b";
const COLORS = `(?:${ESCAPE}\\[[\\d;]{0,12}m){0,4}`;

/**
 * Any of these fields in a text, up to its value: in JSON, whose quotes may be escaped, or without
 * quotes, as in a header, a log, an address or what Rust prints for debugging.
 */
const FIELD_IN_TEXT = new RegExp(
  `(?:(?<!\\\\)(?<quote>\\\\*["'])(?<quoted>${TEXT_NAMES})\\k<quote>\\s*|` +
    `(?:(?<![\\w-])|(?<=\\\\[nrt])|(?<=${ESCAPE}\\[[\\d;]{0,12}m))` +
    `(?<bare>${TEXT_NAMES})\\\\{0,8}["']?${COLORS}[ \\t]{0,8})` +
    `(?::|=>?)(?![:=])${COLORS}\\s*`,
  "gi",
);

/** What Rust writes around a value, such as "Some(Known(". */
const WRAPPERS = /(?:[A-Z][A-Za-z]{0,40}\(\s{0,40}){0,4}/y;

/** The fields that may hold a structure of Rust, and its name; its own fields are read apart. */
const STRUCTURE_FIELD = /(?:account|organization|credits?|limits?|usage|override)$/i;
const STRUCTURE = /[A-Z][A-Za-z]{0,60} ?\{/y;

/** What opens a quoted value. */
const OPENING_QUOTE = /\\*["']/y;

/** An unquoted value: an address, one that may hold spaces, the rest of a header, or one word. */
const ADDRESS_VALUE = /https?:\/\/[^\s"'\\]+/y;
const NAME_VALUE = new RegExp(`[^"\\\\\\r\\n,;&)}\\]${ESCAPE}]+`, "y");
const HEADER_VALUE = new RegExp(`[^"'\\\\\\r\\n${ESCAPE}]+`, "y");
const WORD_VALUE = new RegExp(`[^\\s"'\\\\,;&()[\\]{}${ESCAPE}]+`, "y");

/** The fields that list accounts, masked whole: their ids may be keys, and their names are common. */
const LIST_FIELD = new RegExp(`^(?:accounts|${LIST_NAMES})$`, "i");

/** Those whose value is left to NAMED_ACCOUNT when it is not a structure: it may hold several ids. */
const LIST_ONLY_FIELD = new RegExp(`^(?:${LIST_NAMES})$`, "i");

/** The values that mean that there is none; the end of the text may cut them. */
const NO_VALUES = ["null", "None", "undefined"];

/** The field whose object is read into: the type of the account must stay readable. */
const ACCOUNT_OBJECT_KEY = "account";

/**
 * The fields always masked, even when null: the state of the account, which their absence tells
 * too, and what the moderation says of a message.
 */
const ALWAYS_MASKED_KEY =
  /^(?:moderation|workspace_?name|available_?access_?programs|availability_?nux|daybreak_?(?:enabled|program_?propagation_?enrolled))$/i;

/** The notification that gives the verdicts of OpenAI's moderation on the owner's prompts. */
const MODERATION_METHOD = "turn/moderationMetadata";

/** The field that holds a snapshot of the limits. */
const LIMITS_FIELD = /^rate_?limits$/i;

/** What is written for it: every field that the schema gives it, without a value. */
const NEUTRAL_LIMITS: Record<string, null> = {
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

/** The field that holds a snapshot of the limits for each id of a limit. */
const ID_KEYED_FIELD = /^rate_?limits_?by_?limit_?id$/i;

/** The field that lists what was used each day. */
const USAGE_LIST_FIELD = /^daily_?usage_?buckets$/i;

/**
 * The code of a login as Codex displays it: only colors and the time it lasts come before it. The
 * server chooses its form, so any group of capitals and digits is taken there.
 */
const DISPLAYED_CODE = new RegExp(
  "(?<![A-Z0-9-])(?=[A-Z0-9-]{6})[A-Z0-9]{3,10}(?:-[A-Z0-9]{3,10}){0,3}(?![\\w-])" +
    "(?<=\\b(?:[Oo]ne-time|[Dd]evice|[Uu]ser) code\\b" +
    `(?:[:\\s]|is|\\([^()"\\n]{0,60}\\)|${ESCAPE}\\[[\\d;]{0,12}m){0,30}[A-Z0-9-]{6,43})`,
  "g",
);

/** An id of an account, even cut. */
const ACCOUNT_ID = "[0-9a-f]{8}(?:-[0-9a-f]{0,12}){0,4}(?!\\w)";

/** What may stand on each side of the comma of a list: quotes and newlines, even escaped. */
const LIST_SPACE = "[\\s\"'`\\\\nrt]{0,40}";
const ACCOUNT_ID_LIST = `${ACCOUNT_ID}(?:${LIST_SPACE}(?:,|;|and|or)${LIST_SPACE}${ACCOUNT_ID})*`;

/** The ids that a sentence gives after these words; those of threads and turns stay readable. */
const NAMED_ACCOUNT = new RegExp(
  "(?<=(?:account|workspace|belongs? to)(?:s|\\(s\\))?(?:[ _-]?id(?:s|\\(s\\))?)?[\\s\"'`:=#(\\[\\\\]{1,6})" +
    ACCOUNT_ID_LIST,
  "gi",
);

/** One number of an IPv4 address, and an address, apart from the local ones. */
const IPV4_NUMBER = "(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)";
const IPV4 = new RegExp(
  `(?<!\\d|\\d\\.)(?!127\\.|0\\.0\\.0\\.0)(?:${IPV4_NUMBER}\\.){3}${IPV4_NUMBER}(?!\\.?\\d)`,
  "g",
);

/**
 * An IPv6 address: eight groups, or fewer around "::" with a digit in them, so that the paths of Rust
 * and the times stay readable.
 */
const IPV6_GROUPS = "[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}";
const IPV6 = new RegExp(
  `(?:(?<![\\w:])|(?<=\\\\[nrt])|(?<=${ESCAPE}\\[[\\d;]{0,12}m))` +
    `(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?=[a-f:]{0,40}\\d)${IPV6_GROUPS}::(?:${IPV6_GROUPS})?)` +
    "(?![\\w:])",
  "gi",
);

/**
 * What must not stay in any text. The long forms need nothing before them, since an escape code may
 * be glued to them; the short key needs a boundary, so that "task-2" and "disk-usage" stay readable.
 */
const SECRET_TEXTS = [
  // A JWT, even cut.
  /eyJ[\w-]+(?:\.[\w-]*)*/g,
  // An API key, even one that an error message masks in part with stars.
  /(?<![A-Za-z0-9])sk-[\w*-]+|sk-[\w*-]{32,}/g,
  // A refresh token that is not a JWT.
  /(?<![A-Za-z0-9])rt[_.][\w.-]{20,}|rt[_.][\w.-]{40,}/g,
  // What follows "Bearer", unless it reads as a word.
  /(?<=bearer\s{1,3})(?:(?=[A-Za-z.~+/=_-]{0,40}\d)[\w.~+/=-]+|[\w.~+/=-]{16,})/gi,
  // The code of a login, in an address or as Codex displays it.
  /(?<=[?&#](?:code|state|code_challenge)=)[^&\s"'\\<>]+/g,
  DISPLAYED_CODE,
  // The id of an account in a path, and one that tells by itself what it is.
  /(?<=(?:\/(?:accounts|workspaces|organizations)|(?<![\w-])account)\/)(?=[A-Za-z_-]*\d)[\w-]{8,}/g,
  /(?:(?<![\w-])|(?<=\\[nrt]))(?:org|user|proj)-(?=[A-Za-z]*\d)[A-Za-z0-9]{16,}/g,
  NAMED_ACCOUNT,
  // The address of the owner's network, as the page of an error quotes it.
  IPV4,
  IPV6,
  // The ray of a request to Cloudflare, by its form or after its name, even in a page.
  /(?<![0-9a-f])[0-9a-f]{16}-[A-Z]{3}(?![A-Za-z0-9])/g,
  /(?<=\bray id\b[^\w<]{0,6}(?:<[^<>]{0,60}>[^\w<]{0,6}){0,3})(?=[\w-]{0,40}\d)[\w-]{6,}/gi,
  // The id of a request, by its form or after its name; the short ones of app-server stay readable.
  /(?<![A-Za-z0-9])req_[\w-]{4,}/g,
  /(?<=\brequest[ _-]?id["'\\]{0,8}[\s:=(]{1,4}["'\\]{0,8})(?=[\w-]{0,60}\d)[\w-]{6,}/gi,
  // An e-mail address in a URL.
  /[\w.+%-]{1,64}%40[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g,
  // An e-mail address; its last label has letters only, unlike the version in "codex@0.179.0".
  /[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g,
  // A message about the owner's limits, as Codex and its API word them, up to the end of its line.
  /(?:you(?:['’]ve)? )?(?:hit|reached) your [^"\\\n.]{0,60}\b(?:limit|cap)\b[^"\\\n]*/gi,
  /(?:you['’]re |your workspace is )out of credits[^"\\\n]*/gi,
  /[^"\\\n.]{0,80}(?:has reached its [^"\\\n.]{0,40}\blimit\b|\bupgrade to (?:plus|pro)\b)[^"\\\n]*/gi,
  /(?:usage limit reached|(?:your )?included usage is exhausted)[^"\\\n]*/gi,
  /(?:(?:heads up, )?you have )?less than \d{1,3}% of your [^"\\\n.]{0,60}\blimit\b[^"\\\n]*/gi,
  /(?:quota exceeded\. check your plan|try again at )[^"\\\n]*/gi,
  // A home folder other than the container user's, which may be cut at the end of a delta.
  /\/(?:home\/(?!node(?![\w-]|\.\w)|n(?:od?)?$)[\w.-]+|Users\/[\w.-]+|root\b)/g,
];

/** Reads what the pattern finds exactly at this place; empty when it finds nothing. */
function readAt(pattern: RegExp, text: string, start: number): string {
  pattern.lastIndex = start;
  return pattern.exec(text)?.[0] ?? "";
}

/**
 * Finds where a quoted value ends, and whether its own quote closes it. It also ends at a raw
 * newline, at the end of the text, or at the quote of the text that holds it, less escaped.
 */
function findQuotedEnd(
  text: string,
  start: number,
  quote: string,
): { end: number; isClosed: boolean } {
  const mark = quote.slice(-1);
  const depth = quote.length - 1;
  // Each level of JSON doubles the backslashes and adds one before a quote.
  const period = 2 * (depth + 1);
  let backslashes = 0;
  let end = start;
  let isClosed = false;
  let isOver = false;
  while (!isOver && end < text.length) {
    const character = text[end];
    if (character === "\n" || character === "\r") {
      isOver = true;
    } else if (character === mark && backslashes < depth) {
      isOver = true;
      end -= backslashes;
    } else {
      isClosed = character === mark && (backslashes - depth) % period === 0;
      isOver = isClosed;
      if (character === "\\") {
        backslashes += 1;
      } else {
        backslashes = 0;
      }
      end += 1;
    }
  }
  return { end, isClosed };
}

/**
 * Finds the bracket that closes the list or the object opened just before `start`, apart from those
 * held by its strings. Without one, gives the end of the text, or of the quoted text that holds it.
 */
function findStructureEnd(text: string, start: number, depth: number): number {
  let openBrackets = 1;
  let backslashes = 0;
  let end = start;
  let isOver = false;
  while (!isOver && end < text.length) {
    const character = text.charAt(end);
    let next = end + 1;
    if (character === '"' && backslashes < depth) {
      isOver = true;
      next = end - backslashes;
    } else if (character === '"') {
      next = findQuotedEnd(text, next, text.slice(end - backslashes, next)).end;
    } else if ("[{".includes(character)) {
      openBrackets += 1;
    } else if ("]}".includes(character)) {
      openBrackets -= 1;
      if (openBrackets === 0) {
        isOver = true;
        next = end;
      }
    }
    if (character === "\\") {
      backslashes += 1;
    } else {
      backslashes = 0;
    }
    end = next;
  }
  return end;
}

/** Reads the unquoted value of a field; empty when it has none, or one that need not be masked. */
function readUnquotedValue(text: string, start: number, name: string, isCommon: boolean): string {
  let value = "";
  const isStructure = STRUCTURE_FIELD.test(name) && readAt(STRUCTURE, text, start) !== "";
  if (!isStructure) {
    let pattern = WORD_VALUE;
    if (AUTHORIZATION_FIELD.test(name)) {
      pattern = HEADER_VALUE;
    } else if (NAME_FIELD.test(name)) {
      pattern = NAME_VALUE;
    }
    const word = readAt(WORD_VALUE, text, start);
    const isEndOfText = start + word.length === text.length;
    const isNothing = NO_VALUES.some(
      (nothing) => word === nothing || (isEndOfText && nothing.startsWith(word)),
    );
    const isSentence = isCommon && !STATE_VALUE.test(word);
    const isMasked = word !== "" && !isNothing && !isSentence;
    if (isMasked) {
      value = readAt(ADDRESS_VALUE, text, start) || readAt(pattern, text, start);
    }
  }
  return value;
}

/**
 * Masks the values of the known fields held by a text. A value that the end of the text cuts stays
 * open, so that holdsSecret() sees what follows it in the next delta.
 */
function maskFields(text: string): string {
  let masked = "";
  let copied = 0;
  FIELD_IN_TEXT.lastIndex = 0;
  let field = FIELD_IN_TEXT.exec(text);
  while (field !== null) {
    const fieldEnd = field.index + field[0].length;
    const wrappers = readAt(WRAPPERS, text, fieldEnd);
    const start = fieldEnd + wrappers.length;
    const quote = readAt(OPENING_QUOTE, text, start);
    const name = field.groups?.quoted ?? field.groups?.bare ?? "";
    const jsonQuote = field.groups?.quote ?? "";
    const isStructure = LIST_FIELD.test(name) && "[{".includes(text.charAt(start) || " ");
    const isListOnly = LIST_ONLY_FIELD.test(name);
    const isQuoted = quote !== "" && !isListOnly;
    let end = start;
    if (isStructure) {
      end = findStructureEnd(text, start + 1, Math.max(jsonQuote.length - 1, 0));
      masked += `${text.slice(copied, start + 1)}${PLACEHOLDER}`;
      copied = end;
    } else if (isQuoted) {
      const quoted = findQuotedEnd(text, start + quote.length, quote);
      end = quoted.end;
      masked += `${text.slice(copied, start)}${quote}${PLACEHOLDER}`;
      if (quoted.isClosed) {
        masked += quote;
      }
      copied = end;
    } else if (!isListOnly) {
      // "The account: it is…" is a sentence, unlike "account=it" or "balance: 12".
      const isCommon = COMMON_NAME.test(name) && wrappers === "" && !field[0].includes("=");
      const value = readUnquotedValue(text, start, name, isCommon);
      if (value !== "") {
        end = start + value.length;
        masked += `${text.slice(copied, start)}${jsonQuote}${PLACEHOLDER}`;
        if (end < text.length) {
          masked += jsonQuote;
        }
        copied = end;
      }
    }
    FIELD_IN_TEXT.lastIndex = end;
    field = FIELD_IN_TEXT.exec(text);
  }
  return masked + text.slice(copied);
}

/** Masks the secrets of one text. */
function redactText(text: string): string {
  let redacted = maskFields(text);
  for (const secret of SECRET_TEXTS) {
    redacted = redacted.replace(secret, PLACEHOLDER);
  }
  return redacted;
}

/**
 * Gives what is written for a field of the subscription. It depends on the field's name only, never
 * on its value, since a value that is there, or its type, tells the plan too.
 */
function neutralize(key: string): unknown {
  let neutral: unknown = null;
  if (ID_KEYED_FIELD.test(key)) {
    neutral = {};
  } else if (LIMITS_FIELD.test(key)) {
    neutral = { ...NEUTRAL_LIMITS };
  } else if (USAGE_LIST_FIELD.test(key)) {
    neutral = [];
  }
  return neutral;
}

/** Masks the verdicts in the parameters of a notification of the moderation. */
function maskModeration(parameters: unknown): unknown {
  let masked = parameters;
  if (typeof parameters === "object" && parameters !== null) {
    masked = { ...parameters, metadata: PLACEHOLDER };
  }
  return masked;
}

/**
 * Copies a message without what must not be committed: tokens, e-mails, accounts, home folders and
 * the state of the subscription. Never call `accountSession/*`: it names people by
 * fields too common to be masked, such as `name`, `displayName` and `sessionId`.
 */
export function redact(message: unknown): unknown {
  let redacted = message;
  if (typeof message === "string") {
    redacted = redactText(message);
  } else if (Array.isArray(message)) {
    redacted = message.map((item) => redact(item));
  } else if (typeof message === "object" && message !== null) {
    const isModeration = "method" in message && message.method === MODERATION_METHOD;
    const entries = Object.entries(message).map(([key, item]: [string, unknown]) => {
      const isReadInto = key === ACCOUNT_OBJECT_KEY && typeof item === "object";
      const isMasked = MASKED_KEY.test(key) && !isReadInto;
      let redactedItem: unknown = PLACEHOLDER;
      if (SUBSCRIPTION_KEY.test(key)) {
        redactedItem = neutralize(key);
      } else if (ALWAYS_MASKED_KEY.test(key)) {
        redactedItem = PLACEHOLDER;
      } else if (item === null) {
        redactedItem = null;
      } else if (isModeration && key === "params") {
        redactedItem = redact(maskModeration(item));
      } else if (!isMasked) {
        redactedItem = redact(item);
      }
      return [redactText(key), redactedItem];
    });
    redacted = Object.fromEntries(entries);
  }
  return redacted;
}
