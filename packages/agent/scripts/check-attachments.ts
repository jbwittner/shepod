/**
 * Checks with the real Claude Code, and a fake API, that an image attached to a message reaches the model at
 * once, and still at the next message; and that any other file is only named. Run it after each update of the
 * SDK, with `pnpm --filter @jbwittner/shepod-agent check:attachments`; no token nor network is needed.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { query } from "@anthropic-ai/claude-agent-sdk";
import { type AgentEvent, AgentEventKind, AttachmentType } from "@jbwittner/shepod-common";
import { z } from "zod";

import { ClaudeDriver } from "../src/drivers/claude.ts";
import type { DriverTurn, ReceivedAttachment } from "../src/turns/agent-driver.ts";
import { type ApiRequest, FAKE_TOKEN, MODEL, startApi } from "./fake-api.ts";
import { madeUpPng } from "./made-up-png.ts";

/** Longest duration of one turn. */
const TURN_TIMEOUT_MS = 40_000;

/** The dimensions of the images of the checks: a small one, and the largest one that is shown. */
const SIDES = [
  { width: 640, height: 400 },
  { width: 3000, height: 3000 },
];

/** An image of a request. */
const ImageSchema = z.looseObject({
  type: z.literal("image"),
  source: z.looseObject({ media_type: z.string(), data: z.string() }),
});

/** The messages of a request, whose content may be a text. */
const MessagesSchema = z.array(
  z.looseObject({ content: z.union([z.string(), z.array(z.unknown())]) }),
);

/** The data of the images that this request shows to the model. */
function imagesOf(request: ApiRequest | undefined): string[] {
  const images: string[] = [];
  for (const { content } of MessagesSchema.parse(request?.messages ?? [])) {
    if (typeof content !== "string") {
      for (const block of content) {
        const image = ImageSchema.safeParse(block);
        if (image.success) {
          images.push(image.data.source.data);
        }
      }
    }
  }
  return images;
}

/** Runs this turn, and gives its events. */
async function runTurn(driver: ClaudeDriver, turn: DriverTurn): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of driver.runTurn(turn, AbortSignal.timeout(TURN_TIMEOUT_MS))) {
    events.push(event);
  }
  return events;
}

/** What is wrong with a message with an image of these dimensions, then with the next message. */
async function findProblems(width: number, height: number): Promise<string[]> {
  const problems: string[] = [];
  const home = realpathSync(mkdtempSync(join(tmpdir(), "shepod-attachments-")));
  const api = await startApi([], []);
  let hasSession = false;
  const driver = new ClaudeDriver({
    token: FAKE_TOKEN,
    otherTokens: [],
    environment: {
      PATH: process.env["PATH"],
      HOME: home,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    sdk: {
      // Not the real one, which would read the sessions of whoever runs this script.
      getSessionInfo: (sessionId) => {
        let info: { sessionId: string; summary: string; lastModified: number } | undefined;
        if (hasSession) {
          info = { sessionId, summary: "", lastModified: 0 };
        }
        return Promise.resolve(info);
      },
      query: ({ prompt, options }) => {
        const env = { ...options?.env, ANTHROPIC_BASE_URL: api.url };
        return query({ prompt, options: { ...options, env } });
      },
    },
    onQuota: () => true,
  });
  const image = madeUpPng(width, height);
  const imagePath = join(home, "one.png");
  const textPath = join(home, "server.log");
  writeFileSync(imagePath, image.content);
  writeFileSync(textPath, "SECRET-LINE");
  const attachments: ReceivedAttachment[] = [
    { path: imagePath, mediaType: AttachmentType.png, size: image.content.length, width, height },
    { path: textPath, mediaType: AttachmentType.other, size: 11 },
  ];
  const turn: DriverTurn = {
    conversationId: randomUUID(),
    text: "look at this",
    model: MODEL,
    hasHistory: false,
    folder: home,
  };

  const first = await runTurn(driver, { ...turn, attachments });
  const requestOfFirst = api.requests.at(-1);
  hasSession = true;
  const second = await runTurn(driver, { ...turn, text: "and now?", hasHistory: true });
  const requestOfSecond = api.requests.at(-1);
  api.close();
  rmSync(home, { recursive: true, force: true });

  for (const [name, events, request] of [
    ["the message", first, requestOfFirst],
    ["the next message", second, requestOfSecond],
  ] as const) {
    if (events.at(-1)?.kind !== AgentEventKind.completed) {
      problems.push(`${name} ended with ${JSON.stringify(events.at(-1))}`);
    }
    const images = imagesOf(request);
    if (images.length !== 1) {
      problems.push(`${name} showed ${images.length} images`);
    }
    const said = JSON.stringify(request?.messages ?? []);
    if (!said.includes(imagePath) || !said.includes(textPath)) {
      problems.push(`${name} did not name the files`);
    }
    if (said.includes("SECRET-LINE")) {
      problems.push(`${name} held the content of a file that is no image`);
    }
    const isSame = images[0] === image.content.toString("base64");
    process.stdout.write(`note   ${width} px, ${name}: image ${isSame ? "as given" : "changed"}\n`);
  }
  if (requestOfSecond === requestOfFirst) {
    problems.push("the next message asked nothing");
  }
  return problems;
}

// The agent's own lines would be mixed with the results.
console.log = (line: string): void => {
  console.error(line);
};

const results = await Promise.all(
  SIDES.map(async ({ width, height }) => {
    const problems = await findProblems(width, height);
    const name = `image of ${width} × ${height} px, on both messages`;
    if (problems.length === 0) {
      process.stdout.write(`ok     ${name}\n`);
    } else {
      process.stdout.write(`FAIL   ${name}: ${problems.join("; ")}\n`);
    }
    return problems.length === 0;
  }),
);
process.exitCode = results.every((isRight) => isRight) ? 0 : 1;
