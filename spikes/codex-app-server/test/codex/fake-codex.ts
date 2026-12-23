// Stands for `codex app-server` in the tests of startCodex: it answers a few made-up methods.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { z } from "zod";

/** Any message of the client; `params` holds what the made-up methods need. */
const ClientMessageSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  params: z
    .object({
      deltas: z.array(z.string()).optional(),
      method: z.string().optional(),
      text: z.string().optional(),
    })
    .optional(),
  error: z.unknown().optional(),
});

/** The id of the request by which this process asks for an approval. */
const APPROVAL_ID = "approval";

/** How the test wants this process to misbehave. */
const mode = process.env.FAKE_MODE;

/** The id of the client's request that waits for the answer to the approval. */
let askerId: string | number | undefined;

/** Writes one message to the client. */
function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const isStubborn = mode === "stubborn";
if (isStubborn) {
  // Like the native binary under Codex's launcher: it holds the output, and ignores the end.
  spawn("sleep", ["60"], { stdio: "inherit" });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, error } = ClientMessageSchema.parse(JSON.parse(line));
  if (method === "initialize" && mode === "dies") {
    process.exit(1);
  } else if (method === "initialize" && mode === "refuses") {
    // Two halves of an e-mail address: the transcript is refused too.
    for (const delta of ["jane.doe@exam", "ple.org"]) {
      send({ method: "item/agentMessage/delta", params: { itemId: "item-1", delta } });
    }
    send({ id, error: { code: -32_600, message: "not today" } });
  } else if (method === "initialize" && mode === "silent") {
    process.stderr.write("no answer to come\n");
  } else if (method === "initialize") {
    send({ id, result: {} });
  } else if (method === "probe") {
    const { env, argv, pid } = process;
    send({ id, result: { argv: argv.slice(2), env, pid } });
  } else if (method === "stream") {
    const place = { threadId: "thread-1", turnId: "turn-1", itemId: "item-1" };
    for (const delta of params?.deltas ?? []) {
      send({ method: "item/agentMessage/delta", params: { ...place, delta } });
    }
    send({ id, result: {} });
  } else if (method === "ask") {
    askerId = id;
    send({ id: APPROVAL_ID, method: params?.method, params: {} });
  } else if (method === "complain") {
    process.stderr.write(`${params?.text ?? ""}\n`);
    send({ id, result: {} });
  } else if (id === APPROVAL_ID) {
    send({ id: askerId, result: error });
  }
});
