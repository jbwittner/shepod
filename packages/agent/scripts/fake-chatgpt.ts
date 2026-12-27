/**
 * A fake ChatGPT for the checks that run the real Codex: its model, its account, its login server and
 * its made-up logins. Everything is on this machine: no account, no real token nor network is needed.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from "node:zlib";

import { z } from "zod";

import {
  createStartCodex,
  type StartCodex,
  type StartCodexOptions,
} from "../src/drivers/codex-process.ts";
import { codexArguments } from "../src/drivers/codex-settings.ts";

/** The workspace of a login, when a check does not need another one. */
export const ACCOUNT = "acct-made-up";

/** Only this machine reaches the servers. */
const HOST = "127.0.0.1";

/** The login file of Codex, in the home folder. */
const LOGIN_FILE = join(".codex", "auth.json");

const LOGIN_FILE_MODE = 0o600;

const SECOND_MS = 1_000;

/** How long the tokens given by a renewal live: a day. */
const RENEWED_LIFETIME_S = 86_400;

/** Length of the part of a token that nobody could write by chance. */
const TOKEN_BYTES = 12;

/** The parts of the addresses by which the requests are told apart. */
const RENEWAL_PATH = "/oauth/token";
const ACCOUNT_PATH = "/accounts/check";
const MODEL_PATH = "/v1/responses";
const USAGE_PATH = "/wham/usage";

/** What the fake ChatGPT says of the quotas: the share used, the length and when each starts again. */
export const USED_QUOTAS = {
  fiveHours: { percent: 7, minutes: 300, resetAfterS: 7_200 },
  week: { percent: 11, minutes: 10_080, resetAfterS: 400_000 },
} as const;

/** What starts an address, and one setting in the arguments of Codex: its name, then its value. */
const ADDRESS = /\w+:\/\/[^"\s]*/g;
const SETTING = /^([\w.]+)=(.*)$/s;

/** The settings and the variables without which Codex would use a real address of its own. */
const ADDRESS_SETTINGS = ["chatgpt_base_url", "openai_base_url"];
const ADDRESS_VARIABLES = [
  "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
];

const STATUS_OK = 200;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_NOT_FOUND = 404;

/** How each way to compress a body is undone. */
const DECODERS: Record<string, (body: Buffer) => Buffer> = {
  br: brotliDecompressSync,
  gzip: gunzipSync,
  zstd: zstdDecompressSync,
};

/** A window of the quotas, as the real server describes it. */
function describeWindow(quota: (typeof USED_QUOTAS)[keyof typeof USED_QUOTAS]): unknown {
  return {
    used_percent: quota.percent,
    limit_window_seconds: quota.minutes * 60,
    reset_after_seconds: quota.resetAfterS,
    reset_at: Math.floor(Date.now() / 1000) + quota.resetAfterS,
  };
}

/** What the real server says of the quotas, reduced to what Codex needs. */
function describeUsage(): Record<string, unknown> {
  return {
    plan_type: "plus",
    rate_limit: {
      allowed: true,
      limit_reached: false,
      primary_window: describeWindow(USED_QUOTAS.fiveHours),
      secondary_window: describeWindow(USED_QUOTAS.week),
    },
  };
}

/** What is read of a request to the model. */
const ModelBodySchema = z.looseObject({
  model: z.string(),
  input: z.array(z.unknown()),
  tools: z.array(z.unknown()).optional(),
});

/** What is read of a request for new tokens, and of a login file. */
const RenewalSchema = z.looseObject({ refresh_token: z.string() });
const LoginSchema = z.looseObject({
  tokens: z.looseObject({
    id_token: z.string(),
    access_token: z.string(),
    refresh_token: z.string(),
    account_id: z.string(),
  }),
});

/** A made-up login. Its number follows the order in which the logins were made, renewals included. */
export type FakeLogin = {
  number: number;
  account: string;
  idToken: string;
  accessToken: string;
  refreshToken: string;
};

/** One request to the model: its body, and the number of the login that it was sent with. */
export type ModelRequest = {
  body: z.infer<typeof ModelBodySchema>;
  login: number | undefined;
};

/** A tool that the fake model asks for: a function, maybe of a group, or a program for `exec`. */
export type ToolCall =
  | { name: string; arguments: Record<string, unknown>; namespace?: string }
  | { name: string; input: string };

/** What the fake model answers: these pieces of text, then a tool or the end of its turn. */
export type ModelReply = {
  text?: string[];
  /** Waited for between the first piece of text and the others. */
  hold?: Promise<unknown>;
  call?: ToolCall;
  /** Refuses the request instead, which fails the turn. */
  isRefused?: boolean;
};

export type FakeChatgptOptions = {
  /** Gives the answer to each request to the model; undefined refuses its login. */
  reply: (
    request: ModelRequest,
    index: number,
  ) => ModelReply | undefined | Promise<ModelReply | undefined>;
  /** Waited for before each renewal is answered. */
  beforeRenewal?: () => Promise<unknown>;
  /** Called at each renewal; true cuts the request, whose token is then not used up. */
  isLoginServerDown?: () => boolean;
};

/** A fake ChatGPT that runs. */
export type FakeChatgpt = {
  /** For createLocalStartCodex: every address of Codex leads here, that of the login server included. */
  settings: Record<string, string>;
  extraEnvironment: Record<string, string>;
  /** The path of every request received here, whatever it asks for, in order. */
  paths: string[];
  /** Every request to the model, in order. */
  requests: ModelRequest[];
  /** Every login that was made, renewals included, in order. */
  logins: FakeLogin[];
  /** For each renewal that was asked, the number of the login that asked it; 0 for one that is refused. */
  renewals: number[];
  /** The other addresses that Codex, or a command, tried to reach: they were refused. */
  refusedHosts: string[];
  /** Makes a login whose access token lives this long, less than zero for one that has expired. */
  createLogin(lifetimeS: number, account?: string): FakeLogin;
  close(): void;
};

/**
 * The only way for a check to start the real Codex. Throws, before any start, unless every address that
 * Codex would get is on this machine: a real one, forced by the agent and not replaced, would be used.
 */
export function createLocalStartCodex(options: StartCodexOptions): StartCodex {
  const settings = new Map<string, string>();
  for (const argument of codexArguments(options.settings)) {
    const [, name, value] = SETTING.exec(argument) ?? [];
    if (name !== undefined && value !== undefined) {
      // The last value wins, as for Codex.
      settings.set(name, value);
    }
  }
  const variables = options.extraEnvironment ?? {};
  const needed = [
    ...ADDRESS_SETTINGS.map((name) => ({ name, value: settings.get(name) })),
    ...ADDRESS_VARIABLES.map((name) => ({ name, value: variables[name] })),
  ];
  for (const { name, value } of needed) {
    if (value?.includes("://") !== true) {
      throw new Error(`codex is not started: ${name} has no address`);
    }
  }
  for (const [name, value] of [...settings, ...Object.entries(variables)]) {
    const addresses = value.match(ADDRESS) ?? [];
    if (addresses.some((address) => new URL(address).hostname !== HOST)) {
      throw new Error(`codex is not started: ${name} leads out of this machine`);
    }
  }
  return createStartCodex(options);
}

/** Writes a part of a JWT. */
function encodePart(part: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(part)).toString("base64url");
}

/** Makes an unsigned JWT that expires in this time: no real server would take it. */
function createToken(name: string, account: string, lifetimeS: number): string {
  const nowS = Math.floor(Date.now() / SECOND_MS);
  const claims = {
    jti: `${name}-${randomBytes(TOKEN_BYTES).toString("hex")}`,
    email: "nobody@example.org",
    iat: nowS,
    exp: nowS + lifetimeS,
    "https://api.openai.com/auth": {
      chatgpt_account_id: account,
      chatgpt_plan_type: "plus",
      chatgpt_user_id: "user-made-up",
    },
  };
  const signature = Buffer.from("made-up").toString("base64url");
  return [encodePart({ alg: "RS256", typ: "JWT" }), encodePart(claims), signature].join(".");
}

/** Puts this login in a home folder, at once, as Codex does. */
export function writeLogin(home: string, login: FakeLogin): void {
  const file = join(home, LOGIN_FILE);
  const newFile = `${file}.new`;
  const content = {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: login.idToken,
      access_token: login.accessToken,
      refresh_token: login.refreshToken,
      account_id: login.account,
    },
    last_refresh: new Date().toISOString(),
  };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(newFile, JSON.stringify(content), { mode: LOGIN_FILE_MODE });
  renameSync(newFile, file);
}

/** The number of the login that a home folder holds; undefined when it is another one, or none. */
export function readLoginNumber(home: string, { logins }: FakeChatgpt): number | undefined {
  let number: number | undefined;
  try {
    const { tokens } = LoginSchema.parse(JSON.parse(readFileSync(join(home, LOGIN_FILE), "utf8")));
    const login = logins.find(
      ({ account, accessToken, refreshToken }) =>
        account === tokens.account_id &&
        accessToken === tokens.access_token &&
        refreshToken === tokens.refresh_token,
    );
    number = login?.number;
  } catch {
    // There is none, or not a whole one.
  }
  return number;
}

/** What ChatGPT says of this workspace. */
function describeAccount(account: string): Record<string, unknown> {
  return {
    accounts: [
      {
        id: account,
        account_id: account,
        name: "made up",
        structure: "personal",
        plan_type: "plus",
        account_user_role: "account-owner",
        is_deactivated: false,
        workspace_backend_origin: "https://chatgpt.invalid",
        account_routing_override: "NO_CONSTRAINT",
      },
    ],
    default_account_id: account,
    account_ordering: [account],
  };
}

/** Streams one answer of the model; the index makes its ids unique. */
async function streamReply(
  response: ServerResponse,
  { text = [], hold, call }: ModelReply,
  index: number,
): Promise<void> {
  /** Sends one event. */
  function send(event: { type: string } & Record<string, unknown>): void {
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }

  const id = `response-${index}`;
  response.writeHead(STATUS_OK, { "content-type": "text/event-stream" });
  send({ type: "response.created", response: { id } });
  if (text.length > 0) {
    const message = { type: "message", id: `message-${index}`, role: "assistant" };
    // Codex only streams a text whose item was announced.
    send({
      type: "response.output_item.added",
      output_index: 0,
      item: { ...message, content: [] },
    });
    for (const [position, delta] of text.entries()) {
      if (position === 1) {
        await hold;
      }
      const place = { item_id: message.id, output_index: 0, content_index: 0 };
      send({ type: "response.output_text.delta", ...place, delta });
    }
    const content = [{ type: "output_text", text: text.join(""), annotations: [] }];
    send({ type: "response.output_item.done", output_index: 0, item: { ...message, content } });
  } else {
    await hold;
  }
  if (call !== undefined) {
    const place = { id: `tool-${index}`, call_id: `call-${index}`, name: call.name };
    let item: Record<string, unknown>;
    if ("input" in call) {
      item = { type: "custom_tool_call", ...place, input: call.input };
    } else {
      const { namespace } = call;
      const parameters = JSON.stringify(call.arguments);
      item = { type: "function_call", ...place, namespace, arguments: parameters };
    }
    send({ type: "response.output_item.done", output_index: 1, item });
  }
  const usage = {
    input_tokens: 1,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 1,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 2,
  };
  send({ type: "response.completed", response: { id, usage } });
  response.end();
}

/** Reads the whole body of a request, whatever its compression. */
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(z.instanceof(Buffer).parse(chunk));
  }
  const body = Buffer.concat(chunks);
  const decode = DECODERS[request.headers["content-encoding"] ?? ""];
  return (decode?.(body) ?? body).toString("utf8");
}

/** Starts a fake ChatGPT, to which every address of Codex must lead. */
export async function startFakeChatgpt(options: FakeChatgptOptions): Promise<FakeChatgpt> {
  const requests: ModelRequest[] = [];
  const logins: FakeLogin[] = [];
  const renewals: number[] = [];
  const paths: string[] = [];
  const refusedHosts: string[] = [];
  /** The refresh tokens already used: each one is taken once, as by the real server. */
  const usedTokens = new Set<string>();

  /** Makes the next login. */
  function createLogin(lifetimeS: number, account: string = ACCOUNT): FakeLogin {
    const login: FakeLogin = {
      number: logins.length + 1,
      account,
      idToken: createToken("id", account, lifetimeS),
      accessToken: createToken("access", account, lifetimeS),
      refreshToken: ["made", "up", randomBytes(TOKEN_BYTES).toString("hex")].join("-"),
    };
    logins.push(login);
    return login;
  }

  /** The login that a request was sent with. */
  function findLogin(request: IncomingMessage): FakeLogin | undefined {
    const header = request.headers.authorization ?? "";
    return logins.find(({ accessToken }) => header === `Bearer ${accessToken}`);
  }

  /** Answers a request to renew a login: with a new one, or a refusal when its token was used. */
  async function renew(body: string, response: ServerResponse): Promise<void> {
    const { refresh_token: token } = RenewalSchema.parse(JSON.parse(body));
    const former = logins.find(({ refreshToken }) => refreshToken === token);
    const isValid = former !== undefined && !usedTokens.has(token);
    // As the real server: used up at once, even if the answer never arrives.
    usedTokens.add(token);
    renewals.push(isValid ? former.number : 0);
    await options.beforeRenewal?.();
    if (isValid) {
      const login = createLogin(RENEWED_LIFETIME_S, former.account);
      const answer = {
        id_token: login.idToken,
        access_token: login.accessToken,
        refresh_token: login.refreshToken,
      };
      sendJson(response, STATUS_OK, answer);
    } else {
      sendJson(response, STATUS_UNAUTHORIZED, { error: { code: "refresh_token_reused" } });
    }
  }

  /** Answers one request. */
  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = request.url ?? "";
    paths.push(url);
    const body = await readBody(request);
    const login = findLogin(request);
    if (!url.startsWith("/")) {
      // Sent through the proxy, which this server also is.
      refusedHosts.push(new URL(url).host);
      sendJson(response, STATUS_NOT_FOUND, {});
    } else if (url.includes(RENEWAL_PATH) && options.isLoginServerDown?.() === true) {
      response.destroy();
    } else if (url.includes(RENEWAL_PATH)) {
      await renew(body, response);
    } else if (url.includes(ACCOUNT_PATH)) {
      sendJson(response, STATUS_OK, describeAccount(login?.account ?? ACCOUNT));
    } else if (url.endsWith(USAGE_PATH)) {
      sendJson(response, STATUS_OK, describeUsage());
    } else if (request.method === "POST" && url.startsWith(MODEL_PATH)) {
      const index = requests.length;
      const received = { body: ModelBodySchema.parse(JSON.parse(body)), login: login?.number };
      requests.push(received);
      const reply = await options.reply(received, index);
      if (reply === undefined) {
        sendJson(response, STATUS_UNAUTHORIZED, { error: { message: "refused" } });
      } else if (reply.isRefused === true) {
        sendJson(response, STATUS_BAD_REQUEST, { error: { message: "wrong request" } });
      } else {
        await streamReply(response, reply, index);
      }
    } else {
      sendJson(response, STATUS_NOT_FOUND, {});
    }
  }

  const server = createServer((request, response) => {
    answer(request, response).catch(() => {
      // Codex went away, or sent what cannot be read: it must not wait in vain.
      response.destroy();
    });
  });
  // The tunnels that a program asks a proxy for: none is opened.
  server.on("connect", (request, socket) => {
    refusedHosts.push(request.url ?? "");
    socket.on("error", () => {});
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, resolve);
  });
  const { port } = server.address() as AddressInfo;
  const url = `http://${HOST}:${port}`;
  const provider = "model_providers.fake";
  return {
    settings: {
      chatgpt_base_url: JSON.stringify(`${url}/backend-api`),
      // For the provider of OpenAI, which a check may choose in place of the fake one.
      openai_base_url: JSON.stringify(`${url}/v1`),
      model_provider: JSON.stringify("fake"),
      [`${provider}.name`]: JSON.stringify("fake"),
      [`${provider}.base_url`]: JSON.stringify(`${url}/v1`),
      [`${provider}.wire_api`]: JSON.stringify("responses"),
      // Codex then sends the login of ChatGPT, as to the real model.
      [`${provider}.requires_openai_auth`]: "true",
      [`${provider}.supports_websockets`]: "false",
    },
    extraEnvironment: {
      CODEX_REFRESH_TOKEN_URL_OVERRIDE: `${url}${RENEWAL_PATH}`,
      // Whatever has an address of its own comes here too, and is refused.
      HTTP_PROXY: url,
      HTTPS_PROXY: url,
      ALL_PROXY: url,
      NO_PROXY: `${HOST},localhost`,
    },
    paths,
    requests,
    logins,
    renewals,
    refusedHosts,
    createLogin,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Answers with this JSON. */
function sendJson(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}
