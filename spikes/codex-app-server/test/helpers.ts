import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";

import { z } from "zod";

import { AppServerClient, type Entry } from "../rpc.ts";

/** A made-up JWT, built at run time so that no scanner takes this file for a leak. */
export const MADE_UP_JWT = [
  "ey",
  "JhbGciOiJub25lIn0",
  ".ey",
  "JzdWIiOiJtYWRlLXVwIn0",
  ".bWFkZS11cA",
].join("");

/** A made-up API key, built at run time too. */
export const MADE_UP_KEY = ["s", "k-proj-", "MADEUPAAAA", "BBBBCCCCDDDDEEEEFFFF"].join("");

/** A made-up refresh token that is not a JWT, built at run time too. */
export const MADE_UP_REFRESH_TOKEN = ["r", "t_", "MADEUP".repeat(8)].join("");

/** A made-up e-mail address. */
export const MADE_UP_EMAIL = "jane.doe@mail.example.org";

/** Every way to cut a text in two pieces. */
export function listSplits(text: string): string[][] {
  return Array.from({ length: text.length - 1 }, (_, index) => [
    text.slice(0, index + 1),
    text.slice(index + 1),
  ]);
}

/** One line of a transcript: the given message as app-server sent it. */
export function receivedLine(message: unknown): string {
  return `${JSON.stringify({ direction: "received", message })}\n`;
}

/** The transcript of one agent message streamed as the given deltas. */
export function streamedMessage(deltas: string[], itemId = "item-1"): string {
  return deltas
    .map((delta) =>
      receivedLine({
        method: "item/agentMessage/delta",
        params: { threadId: "thread-1", turnId: "turn-1", itemId, delta },
      }),
    )
    .join("");
}

/** A client connected to streams that the test holds, in place of app-server. */
export type FakeServer = {
  client: AppServerClient;
  /** What the client reported, in order. */
  entries: Entry[];
  /** What the client reads: app-server's output. */
  output: PassThrough;
  /** What the client writes: app-server's input. */
  input: PassThrough;
  /** Sends one message to the client, and waits until it is read. */
  send(message: unknown): Promise<void>;
  /** Answers the last request the client sent for this method. */
  answer(method: string, result: unknown): Promise<void>;
  /** The messages the client wrote since the last call. */
  readWritten(): unknown[];
};

/** What the test reads of a request the client sent. */
const SentRequestSchema = z.object({ id: z.number(), method: z.string() });

/** Connects a client to a fake app-server. */
export function connectFakeServer(): FakeServer {
  const input = new PassThrough();
  const output = new PassThrough();
  const entries: Entry[] = [];
  const client = new AppServerClient({ input, output }, (entry) => {
    entries.push(entry);
  });
  /** Writes one line to the client, then lets the streams deliver it. */
  async function send(message: unknown): Promise<void> {
    output.write(`${JSON.stringify(message)}\n`);
    await setImmediate();
  }
  /** Finds the last request sent for this method, and answers with its id. */
  async function answer(method: string, result: unknown): Promise<void> {
    const request = entries
      .filter((entry) => entry.direction === "sent")
      .map((entry) => SentRequestSchema.safeParse(entry.message).data)
      .findLast((sent) => sent?.method === method);
    await send({ id: request?.id, result });
  }
  /** Parses the lines waiting in the client's output. */
  function readWritten(): unknown[] {
    const waiting: unknown = input.read();
    let text = "";
    if (waiting instanceof Buffer) {
      text = waiting.toString("utf8");
    }
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line): unknown => JSON.parse(line));
  }
  return { client, entries, output, input, send, answer, readWritten };
}
