import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { z } from "zod";

/** What the fake model answers to one request; some of Codex's functions are in a `namespace`. */
export type FakeReply =
  | { kind: "text"; text: string }
  | { kind: "function"; name: string; namespace?: string; arguments: Record<string, unknown> }
  | { kind: "custom"; name: string; input: string };

/** A running fake API: `config` and `environment` are for startCodex, `requests` is what Codex sent. */
export type FakeApi = {
  config: Record<string, string>;
  environment: Record<string, string>;
  requests: Record<string, unknown>[];
  stop(): Promise<void>;
};

/** One server-sent event. */
type StreamEvent = { type: string } & Record<string, unknown>;

/** Only this machine reaches the API. */
const HOST = "127.0.0.1";

/** The start of every path of the API. */
const BASE_PATH = "/v1";

/** The only request that is answered. */
const RESPONSES_PATH = `${BASE_PATH}/responses`;

/** The variable in which Codex looks for the key of this provider. */
const KEY_VARIABLE = "FAKE_API_KEY";

/** The tokens that a response says it used, in this many tokens each way. */
const USED_TOKENS = 10;

const STATUS_OK = 200;
const STATUS_NOT_FOUND = 404;
const STATUS_FAILED = 500;

/** The body of a request. */
const BodySchema = z.record(z.string(), z.unknown());

/** The address of a server that listens on a port. */
const AddressSchema = z.object({ port: z.number() });

/** Writes a text as TOML: a JSON string is a TOML one too. */
function tomlString(text: string): string {
  return JSON.stringify(text);
}

/** The events of one response, from its creation to its usage; `index` makes its ids unique. */
function buildEvents(reply: FakeReply, index: number): StreamEvent[] {
  const responseId = `resp-${index}`;
  const itemId = `item-${index}`;
  const callId = `call-${index}`;
  const events: StreamEvent[] = [{ type: "response.created", response: { id: responseId } }];
  let item: Record<string, unknown>;
  if (reply.kind === "text") {
    const message = { type: "message", id: itemId, role: "assistant" };
    item = { ...message, content: [{ type: "output_text", text: reply.text, annotations: [] }] };
    // Codex only streams a text whose item was announced.
    events.push(
      { type: "response.output_item.added", output_index: 0, item: { ...message, content: [] } },
      {
        type: "response.output_text.delta",
        item_id: itemId,
        output_index: 0,
        content_index: 0,
        delta: reply.text,
      },
    );
  } else if (reply.kind === "function") {
    item = {
      type: "function_call",
      id: itemId,
      call_id: callId,
      name: reply.name,
      arguments: JSON.stringify(reply.arguments),
    };
    if (reply.namespace !== undefined) {
      item["namespace"] = reply.namespace;
    }
  } else {
    item = {
      type: "custom_tool_call",
      id: itemId,
      call_id: callId,
      name: reply.name,
      input: reply.input,
    };
  }
  const usage = {
    input_tokens: USED_TOKENS,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: USED_TOKENS,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: USED_TOKENS + USED_TOKENS,
  };
  events.push(
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: responseId, usage } },
  );
  return events;
}

/** Reads the whole body of a request. */
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(z.instanceof(Buffer).parse(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Starts an API that records each request for a response, and streams what `reply` gives for it.
 * Anything else gets a 404 and is not recorded; a `reply` that throws gives a 500.
 */
export async function startFakeApi(
  reply: (request: Record<string, unknown>, index: number) => FakeReply,
): Promise<FakeApi> {
  const requests: Record<string, unknown>[] = [];

  /** Answers one request, with an error rather than nothing, so that Codex never waits in vain. */
  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const isForResponse = request.method === "POST" && request.url === RESPONSES_PATH;
    let status = STATUS_NOT_FOUND;
    let type = "application/json";
    let body = "{}";
    if (isForResponse) {
      try {
        const decoded = BodySchema.parse(JSON.parse(await readBody(request)));
        const index = requests.length;
        requests.push(decoded);
        body = buildEvents(reply(decoded, index), index)
          .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
          .join("");
        status = STATUS_OK;
        type = "text/event-stream";
      } catch {
        status = STATUS_FAILED;
      }
    }
    response.writeHead(status, { "content-type": type }).end(body);
  }

  const server = createServer((request, response) => {
    void answer(request, response);
  });
  const listening = Promise.withResolvers<undefined>();
  server.once("error", listening.reject);
  server.listen(0, HOST, () => {
    listening.resolve(undefined);
  });
  await listening.promise;
  const { port } = AddressSchema.parse(server.address());

  /** Ends the API and its connections, even those that Codex keeps open. */
  async function stop(): Promise<void> {
    const closing = Promise.withResolvers<undefined>();
    server.close(() => {
      closing.resolve(undefined);
    });
    server.closeAllConnections();
    await closing.promise;
  }

  const provider = "model_providers.fake";
  return {
    config: {
      model_provider: tomlString("fake"),
      [`${provider}.name`]: tomlString("fake"),
      [`${provider}.base_url`]: tomlString(`http://${HOST}:${port}${BASE_PATH}`),
      [`${provider}.env_key`]: tomlString(KEY_VARIABLE),
      [`${provider}.wire_api`]: tomlString("responses"),
      [`${provider}.requires_openai_auth`]: "false",
      [`${provider}.supports_websockets`]: "false",
      "features.enable_request_compression": "false",
    },
    environment: { [KEY_VARIABLE]: "made-up" },
    requests,
    stop,
  };
}
