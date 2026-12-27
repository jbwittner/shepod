/** A fake Claude API for the checks that run the real Claude Code: no token nor network is needed. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { z } from "zod";

/** Words given to every sub-agent, by which the fake API recognizes its requests. */
export const SUBAGENT_WORDS = "YOU-ARE-THE-WORKER";

/** The model asked for, which the fake API does not look at. */
export const MODEL = "claude-sonnet-5-6";

/** A token that no real API would take. */
export const FAKE_TOKEN = "sk-ant-oat01-made-up";

/** A tool that the fake model asks for, after this text if there is one. */
export type ToolUse = { name: string; input: Record<string, unknown>; text?: string };

/** How much of each quota the fake API says is used, in percent. */
export const USED_QUOTAS = { fiveHours: 42, sevenDays: 18 } as const;

/** How long before the quotas start again. */
const QUOTA_RESET_SECONDS = 7_200;

/** The headers by which the real API tells a subscriber what is used, with shares from 0 to 1. */
function quotaHeaders(): Record<string, string> {
  const reset = String(Math.floor(Date.now() / 1000) + QUOTA_RESET_SECONDS);
  const prefix = "anthropic-ratelimit-unified";
  return {
    [`${prefix}-status`]: "allowed",
    [`${prefix}-representative-claim`]: "five_hour",
    [`${prefix}-reset`]: reset,
    [`${prefix}-5h-status`]: "allowed",
    [`${prefix}-5h-utilization`]: String(USED_QUOTAS.fiveHours / 100),
    [`${prefix}-5h-reset`]: reset,
    [`${prefix}-7d-status`]: "allowed",
    [`${prefix}-7d-utilization`]: String(USED_QUOTAS.sevenDays / 100),
    [`${prefix}-7d-reset`]: reset,
  };
}

/** What the checks read in a request to the API. */
const RequestSchema = z.looseObject({
  system: z.unknown(),
  messages: z.array(z.unknown()),
  tools: z.array(z.unknown()).optional(),
});

/** One request for an answer of the model. */
export type ApiRequest = z.infer<typeof RequestSchema>;

/** A fake API listening on a free local port. */
export type FakeApi = {
  url: string;
  /** Every request for an answer, in order. */
  requests: ApiRequest[];
  close(): void;
};

/** The events that stream this block of an answer. */
function streamBlock(
  index: number,
  block: Record<string, unknown>,
  delta: Record<string, unknown>,
): Record<string, unknown>[] {
  return [
    { type: "content_block_start", index, content_block: block },
    { type: "content_block_delta", index, delta },
    { type: "content_block_stop", index },
  ];
}

/** One answer of the model as the API streams it: this tool, or a text that ends the turn. */
function answerWith(tool: ToolUse | undefined, id: number): string {
  let text: string | undefined = "done";
  let reason = "end_turn";
  if (tool !== undefined) {
    text = tool.text;
    reason = "tool_use";
  }
  const blocks: Record<string, unknown>[] = [];
  let index = 0;
  if (text !== undefined) {
    blocks.push(...streamBlock(index, { type: "text", text: "" }, { type: "text_delta", text }));
    index += 1;
  }
  if (tool !== undefined) {
    const block = { type: "tool_use", id: `toolu_${id}`, name: tool.name, input: {} };
    const delta = { type: "input_json_delta", partial_json: JSON.stringify(tool.input) };
    blocks.push(...streamBlock(index, block, delta));
  }
  const message = {
    id: `msg_${id}`,
    type: "message",
    role: "assistant",
    model: MODEL,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  const events: Record<string, unknown>[] = [
    { type: "message_start", message },
    ...blocks,
    {
      type: "message_delta",
      delta: { stop_reason: reason, stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ];
  return events
    .map((event) => `event: ${String(event["type"])}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
}

/** Starts an API whose model asks for these tools one by one, then ends its answer. */
export async function startApi(main: ToolUse[], subagent: ToolUse[]): Promise<FakeApi> {
  const requests: ApiRequest[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      const isMessage = /^\/v1\/messages(\?|$)/.test(request.url ?? "");
      if (isMessage) {
        const received = RequestSchema.parse(JSON.parse(body));
        requests.push(received);
        const { system, messages, tools = [] } = received;
        let tool: ToolUse | undefined;
        // Its instructions, or its first message for one whose instructions are Claude Code's own.
        const start = JSON.stringify([system, messages[0]]);
        if (start.includes(SUBAGENT_WORDS)) {
          tool = subagent.shift();
        } else if (tools.length > 0) {
          tool = main.shift();
        }
        response.writeHead(200, { "content-type": "text/event-stream", ...quotaHeaders() });
        response.end(answerWith(tool, requests.length));
      } else {
        response.writeHead(404).end("{}");
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
