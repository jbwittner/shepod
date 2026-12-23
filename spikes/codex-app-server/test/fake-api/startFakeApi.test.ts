import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { type FakeApi, type FakeReply, startFakeApi } from "../../fake-api.ts";

/** One server-sent event, as the test reads it. */
const EventSchema = z.looseObject({ type: z.string() });

/** The item that an event carries. */
const DoneSchema = z.object({ item: z.record(z.string(), z.unknown()) });

/** The end of a response. */
const CompletedSchema = z.object({
  response: z.object({
    id: z.string(),
    usage: z.object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      total_tokens: z.number(),
    }),
  }),
});

/** Reads the TOML string that a setting holds: a JSON string is one too. */
function readTomlString(value: string | undefined): string {
  return z.string().parse(JSON.parse(value ?? "null"));
}

describe("startFakeApi", () => {
  const started: FakeApi[] = [];

  afterEach(async () => {
    for (const api of started.splice(0)) {
      await api.stop();
    }
  });

  /** Starts an API that gives these replies in order, and is stopped after the test. */
  async function start(...replies: FakeReply[]): Promise<FakeApi> {
    const api = await startFakeApi((_, index) => {
      const reply = replies[index];
      if (reply === undefined) {
        throw new Error("no reply left");
      }
      return reply;
    });
    started.push(api);
    return api;
  }

  /** Sends a request to a path of the API, as Codex does. */
  function post(api: FakeApi, body: string, path = "/responses"): Promise<Response> {
    const baseUrl = readTomlString(api.config["model_providers.fake.base_url"]);
    return fetch(`${baseUrl}${path}`, { method: "POST", body });
  }

  /** Reads the events of an answer; the `event:` line must repeat the type. */
  async function readEvents(response: Response): Promise<z.infer<typeof EventSchema>[]> {
    const text = await response.text();
    return text
      .split("\n\n")
      .filter((block) => block !== "")
      .map((block) => {
        const [name, data] = block.split("\n");
        const event = EventSchema.parse(JSON.parse((data ?? "").replace(/^data: /, "")));
        expect(name).toBe(`event: ${event.type}`);
        return event;
      });
  }

  /** The item of the only `response.output_item.done` among these events. */
  function readItem(events: z.infer<typeof EventSchema>[]): Record<string, unknown> {
    const done = events.filter((event) => event.type === "response.output_item.done");
    expect(done).toHaveLength(1);
    return DoneSchema.parse(done[0]).item;
  }

  it("declares itself as the provider, without an account, WebSocket nor compression", async () => {
    const api = await start();

    expect(readTomlString(api.config["model_providers.fake.base_url"])).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/v1$/,
    );
    expect(api.config).toMatchObject({
      model_provider: '"fake"',
      "model_providers.fake.env_key": '"FAKE_API_KEY"',
      "model_providers.fake.wire_api": '"responses"',
      "model_providers.fake.requires_openai_auth": "false",
      "model_providers.fake.supports_websockets": "false",
      "features.enable_request_compression": "false",
    });
    expect(api.environment["FAKE_API_KEY"]).not.toBe("");
    expect(Object.keys(api.environment)).toEqual(["FAKE_API_KEY"]);
  });

  it("records the decoded bodies in order, and gives them to the reply with their index", async () => {
    const seen: unknown[] = [];
    const api = await startFakeApi((request, index) => {
      seen.push([request, index]);
      return { kind: "text", text: "x" };
    });
    started.push(api);

    await post(api, '{"model":"a"}');
    await post(api, '{"model":"b"}');

    expect(api.requests).toEqual([{ model: "a" }, { model: "b" }]);
    expect(seen).toEqual([
      [{ model: "a" }, 0],
      [{ model: "b" }, 1],
    ]);
  });

  it("answers a text as a message item, streamed too, between created and completed", async () => {
    const api = await start({ kind: "text", text: "hello" });

    const response = await post(api, "{}");
    const events = await readEvents(response);

    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(events.map((event) => event.type)).toEqual([
      "response.created",
      "response.output_item.added",
      "response.output_text.delta",
      "response.output_item.done",
      "response.completed",
    ]);
    expect(events[2]).toMatchObject({ delta: "hello" });
    expect(readItem(events)).toMatchObject({
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: "hello" }],
    });
    const { usage } = CompletedSchema.parse(events.at(-1)).response;
    expect(usage.total_tokens).toBe(usage.input_tokens + usage.output_tokens);
  });

  it("answers a function as a function_call whose arguments are JSON text", async () => {
    const api = await start({ kind: "function", name: "run", arguments: { cmd: "ls" } });

    const events = await readEvents(await post(api, "{}"));

    expect(events.map((event) => event.type)).toEqual([
      "response.created",
      "response.output_item.done",
      "response.completed",
    ]);
    expect(readItem(events)).toMatchObject({
      type: "function_call",
      name: "run",
      arguments: '{"cmd":"ls"}',
      call_id: "call-0",
    });
  });

  it("names the namespace of a function only when the reply gives one", async () => {
    const reply: FakeReply = { kind: "function", name: "spawn_agent", arguments: {} };
    const api = await start({ ...reply, namespace: "collaboration" }, reply);

    const inNamespace = await readEvents(await post(api, "{}"));
    const alone = await readEvents(await post(api, "{}"));

    expect(readItem(inNamespace)["namespace"]).toBe("collaboration");
    expect(readItem(alone)).not.toHaveProperty("namespace");
  });

  it("answers a custom tool as a custom_tool_call whose input is the text itself", async () => {
    const api = await start({ kind: "custom", name: "exec", input: "text(1)" });

    const events = await readEvents(await post(api, "{}"));

    expect(readItem(events)).toMatchObject({
      type: "custom_tool_call",
      name: "exec",
      input: "text(1)",
      call_id: "call-0",
    });
  });

  it("gives each response and each call its own id", async () => {
    const reply: FakeReply = { kind: "function", name: "run", arguments: {} };
    const api = await start(reply, reply);

    const first = await readEvents(await post(api, "{}"));
    const second = await readEvents(await post(api, "{}"));

    expect(readItem(first)["call_id"]).not.toBe(readItem(second)["call_id"]);
    const firstId = CompletedSchema.parse(first.at(-1)).response.id;
    const secondId = CompletedSchema.parse(second.at(-1)).response.id;
    expect(firstId).not.toBe(secondId);
  });

  it("answers 404 to anything else, without recording it", async () => {
    const api = await start();
    const baseUrl = readTomlString(api.config["model_providers.fake.base_url"]);

    const otherPath = await post(api, "{}", "/models");
    const otherMethod = await fetch(`${baseUrl}/responses`);

    expect(otherPath.status).toBe(404);
    expect(otherMethod.status).toBe(404);
    expect(api.requests).toEqual([]);
  });

  it("answers 500, without hanging, when a body is not JSON or the reply fails", async () => {
    const api = await start();

    const notJson = await post(api, "not json");
    const noReply = await post(api, "{}");

    expect(notJson.status).toBe(500);
    expect(noReply.status).toBe(500);
    expect(api.requests).toEqual([{}]);
  });

  it("stops at once, even with a connection kept alive, then refuses connections", async () => {
    const api = await start({ kind: "text", text: "x" });
    await post(api, "{}");

    await api.stop();

    await expect(post(api, "{}")).rejects.toThrow();
    started.length = 0;
  });
});
