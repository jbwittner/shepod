import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import type { TurnAttachment } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AttachmentReceiver,
  type AttachmentReceiverOptions,
} from "../../../src/core-connection/attachment-receiver.ts";
import { CORE_TOKEN, FIRST, temporaryHome } from "../../helpers.ts";

const { conversationId } = FIRST;
const ID = "a1b2c3d4-0000-4000-8000-000000000001";

/** What ends the servers of a test. */
const closings: (() => void)[] = [];

afterEach(() => {
  for (const close of closings.splice(0)) {
    close();
  }
  vi.restoreAllMocks();
});

/** A core that answers each download so; gives its address and the requests it received. */
async function startCore(
  answer: (response: ServerResponse, index: number) => void,
): Promise<{ url: string; requests: IncomingMessage[] }> {
  const requests: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    requests.push(request);
    answer(response, requests.length - 1);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  closings.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, requests };
}

/** The description of a file with this content, with these fields replaced. */
function describeFile(content: string, overrides: Partial<TurnAttachment> = {}): TurnAttachment {
  return {
    id: ID,
    name: "server.log",
    mediaType: "application/octet-stream",
    size: Buffer.byteLength(content),
    digest: createHash("sha256").update(content).digest("hex"),
    ...overrides,
  };
}

/** A receiver for this core, which hardly waits before it tries again. */
function receiverOf(
  url: string | undefined,
  options: Partial<AttachmentReceiverOptions> = {},
): { receiver: AttachmentReceiver; home: string; folder: string } {
  const home = temporaryHome();
  const receiver = new AttachmentReceiver({
    home,
    coreUrl: url,
    readToken: () => CORE_TOKEN,
    retryDelayMs: 1,
    ...options,
  });
  return { receiver, home, folder: join(home, "sessions", `${conversationId}--attachments`) };
}

const NEVER = new AbortController().signal;

describe("AttachmentReceiver.receive", () => {
  it("puts the file on the disk, for its owner only, and gives its path", async () => {
    const core = await startCore((response) => response.end("hello"));
    const { receiver, folder } = receiverOf(core.url);
    const file = describeFile("hello", { name: "my server.log" });

    const received = await receiver.receive(conversationId, [file], NEVER);

    const path = join(folder, ID, "my_server.log");
    expect(received).toEqual([{ path, mediaType: "application/octet-stream", size: 5 }]);
    expect(readFileSync(path, "utf8")).toBe("hello");
    expect(lstatSync(path).mode & 0o777).toBe(0o600);
    expect(core.requests.map(({ method, url }) => [method, url])).toEqual([
      ["GET", `/attachments/${ID}`],
    ]);
    expect(core.requests[0]?.headers.authorization).toBe(`Bearer ${CORE_TOKEN}`);
    // Nothing temporary is left beside it.
    expect(readdirSync(folder)).toEqual([ID]);
  });

  it("gives the dimensions of an image", async () => {
    const core = await startCore((response) => response.end("image"));
    const { receiver } = receiverOf(core.url);
    const image = describeFile("image", { mediaType: "image/png", width: 8, height: 6 });
    const received = await receiver.receive(conversationId, [image], NEVER);
    expect(received[0]).toMatchObject({ mediaType: "image/png", width: 8, height: 6 });
  });

  it("keeps the path of the core's address, for a proxy that serves it in a folder", async () => {
    const core = await startCore((response) => response.end("hello"));
    const { receiver } = receiverOf(`${core.url}/agents/?key=1`);
    await receiver.receive(conversationId, [describeFile("hello")], NEVER);
    expect(core.requests[0]?.url).toBe(`/agents/attachments/${ID}`);
  });

  it("does not download again a file that is there, unless it was changed", async () => {
    const core = await startCore((response) => response.end("hello"));
    const { receiver, folder } = receiverOf(core.url);
    const file = describeFile("hello");
    await receiver.receive(conversationId, [file], NEVER);
    await receiver.receive(conversationId, [file], NEVER);
    expect(core.requests).toHaveLength(1);
    writeFileSync(join(folder, ID, "server.log"), "HELLO");
    await receiver.receive(conversationId, [file], NEVER);
    expect(core.requests).toHaveLength(2);
    expect(readFileSync(join(folder, ID, "server.log"), "utf8")).toBe("hello");
  });

  it("tries again while the core is away or its database is, then goes on", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const core = await startCore((response, index) => {
      if (index === 0) {
        response.destroy();
      } else if (index === 1) {
        response.writeHead(503).end();
      } else if (index === 2) {
        // Cut before the end.
        response.writeHead(200, { "content-length": "5" });
        response.write("he", () => response.destroy());
      } else {
        response.end("hello");
      }
    });
    const { receiver } = receiverOf(core.url);
    const received = await receiver.receive(conversationId, [describeFile("hello")], NEVER);
    expect(received).toHaveLength(1);
    expect(core.requests).toHaveLength(4);
  });

  it("tries again when the core gives nothing for too long", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const core = await startCore((response, index) => {
      if (index > 0) {
        response.end("hello");
      }
    });
    const { receiver } = receiverOf(core.url, { downloadTimeoutMs: 50 });
    await receiver.receive(conversationId, [describeFile("hello")], NEVER);
    expect(core.requests).toHaveLength(2);
  });

  it("gives up once the core has been away for too long", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const core = await startCore((response) => response.writeHead(502).end());
    const { receiver } = receiverOf(core.url, { giveUpAfterMs: 30 });
    await expect(receiver.receive(conversationId, [describeFile("a")], NEVER)).rejects.toThrow(
      "The file server.log could not be received: the core did not give it in time.",
    );
  });

  it("gives all the files of a message the same time, not each one", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    // Each file comes at its second attempt, 60 ms later: the second one is past the 100 ms of both.
    const core = await startCore((response, index) => {
      if (index % 2 === 1) {
        response.end("hello");
      } else {
        response.writeHead(502).end();
      }
    });
    const { receiver } = receiverOf(core.url, { retryDelayMs: 60, giveUpAfterMs: 100 });
    const files = [describeFile("hello"), describeFile("hello", { id: crypto.randomUUID() })];
    await expect(receiver.receive(conversationId, files, NEVER)).rejects.toThrow(
      "the core did not give it in time",
    );
  });

  it.each([
    [404, "the core no longer has it"],
    [401, "the core refused the token of the agent"],
    [426, "the core, or a proxy before it, does not serve files on this port"],
    [400, "the core answered HTTP 400"],
  ])("fails at once on HTTP %i", async (status, reason) => {
    const core = await startCore((response) => response.writeHead(status).end());
    const { receiver } = receiverOf(core.url);
    await expect(receiver.receive(conversationId, [describeFile("a")], NEVER)).rejects.toThrow(
      `The file server.log could not be received: ${reason}.`,
    );
    expect(core.requests).toHaveLength(1);
  });

  it("follows no redirect, which would carry the token elsewhere", async () => {
    const other = await startCore((response) => response.end("hello"));
    const location = other.url.replace("ws:", "http:");
    const core = await startCore((response) => response.writeHead(302, { location }).end());
    const { receiver } = receiverOf(core.url);
    await expect(receiver.receive(conversationId, [describeFile("hello")], NEVER)).rejects.toThrow(
      "the core answered HTTP 302",
    );
    expect(other.requests).toHaveLength(0);
  });

  it.each(["hellO", "hello, and more"])("refuses the content %j of another file", async (text) => {
    const core = await startCore((response) => response.end(text));
    const { receiver, folder } = receiverOf(core.url);
    await expect(receiver.receive(conversationId, [describeFile("hello")], NEVER)).rejects.toThrow(
      "The file server.log could not be received: what the core gave is not this file.",
    );
    expect(existsSync(join(folder, ID, "server.log"))).toBe(false);
  });

  it("stops at once when the turn is stopped, during a download and during a wait", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const silent = await startCore(() => {});
    const away = await startCore((response) => response.writeHead(503).end());
    for (const { url } of [silent, away]) {
      const stop = new AbortController();
      const { receiver } = receiverOf(url, { retryDelayMs: 60_000 });
      const receiving = receiver.receive(conversationId, [describeFile("a")], stop.signal);
      setTimeout(() => {
        stop.abort();
      }, 50);
      await expect(receiving).rejects.toThrow();
    }
  });

  it("refuses a link in place of a folder", async () => {
    const core = await startCore((response) => response.end("hello"));
    const { receiver, home, folder } = receiverOf(core.url);
    const elsewhere = temporaryHome();
    mkdirSync(join(home, "sessions"), { recursive: true });
    symlinkSync(elsewhere, folder);
    await expect(receiver.receive(conversationId, [describeFile("hello")], NEVER)).rejects.toThrow(
      "The file server.log could not be received: its folder is a link.",
    );
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("replaces a link in place of the file, without writing where it leads", async () => {
    const core = await startCore((response) => response.end("hello"));
    const { receiver, folder } = receiverOf(core.url);
    const target = join(temporaryHome(), "target");
    writeFileSync(target, "hello");
    mkdirSync(join(folder, ID), { recursive: true });
    symlinkSync(target, join(folder, ID, "server.log"));
    await receiver.receive(conversationId, [describeFile("hello")], NEVER);
    expect(lstatSync(join(folder, ID, "server.log")).isFile()).toBe(true);
    expect(core.requests).toHaveLength(1);
  });

  it("says that the disk refused the file, with the code of the error only", async () => {
    const core = await startCore((response) => response.end("hello"));
    const { receiver, home } = receiverOf(core.url);
    writeFileSync(join(home, "sessions"), "a file in place of the folder");
    await expect(receiver.receive(conversationId, [describeFile("hello")], NEVER)).rejects.toThrow(
      /^The file server\.log could not be received: the disk of the agent refused it \(E[A-Z]+\)\.$/,
    );
  });

  it("fails without an address or a token", async () => {
    const { receiver } = receiverOf(undefined);
    await expect(receiver.receive(conversationId, [describeFile("a")], NEVER)).rejects.toThrow(
      "the agent has no address or no token of the core",
    );
  });

  it("logs no name", async () => {
    const lines: unknown[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => lines.push(line));
    const core = await startCore((response, index) => {
      response.writeHead(index === 0 ? 503 : 200).end("hello");
    });
    const { receiver } = receiverOf(core.url);
    await receiver.receive(conversationId, [describeFile("hello")], NEVER);
    expect(lines).toHaveLength(1);
    expect(String(lines[0])).toContain(ID);
    expect(String(lines[0])).not.toContain("server.log");
  });
});
