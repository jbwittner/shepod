import { request } from "node:http";

import { ATTACHMENT_SIZE_MAX, AttachmentSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pngOf, postAttachment, type RunningCore, startConversationCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
  vi.restoreAllMocks();
});

/** Starts to send a file, whose rest never comes, and gives the status that the core answers. */
function statusOfUnfinished(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const sending = request(url, { method: "POST", headers }, (response) => {
      resolve(response.statusCode ?? 0);
      sending.destroy();
    });
    sending.on("error", reject);
    sending.write("start");
  });
}

describe("POST /api/attachments", () => {
  it("keeps the file and answers 201 with what it is", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const image = pngOf(640, 400);
    const response = await postAttachment(core.url, headers, "été.png", image);
    expect(response.status).toBe(201);
    const attachment = AttachmentSchema.parse(await response.json());
    expect(attachment).toMatchObject({
      name: "été.png",
      mediaType: "image/png",
      size: image.length,
      width: 640,
      height: 400,
    });
    expect((await store.attachments.read(attachment.id))?.content.equals(image)).toBe(true);
  });

  it("answers 413 to a file over 10 MB, with or without its size, and keeps nothing", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const url = `${core.url}/api/attachments`;
    const fileHeaders = {
      ...headers,
      "content-type": "application/octet-stream",
      "x-attachment-name": "a.log",
    };
    const announced = { ...fileHeaders, "content-length": String(ATTACHMENT_SIZE_MAX + 1) };
    expect(await statusOfUnfinished(url, announced)).toBe(413);
    const silent = await new Promise<number>((resolve) => {
      const sending = request(url, { method: "POST", headers: fileHeaders }, (response) => {
        resolve(response.statusCode ?? 0);
      });
      // The core cuts the connection once it has answered.
      sending.on("error", () => {});
      sending.write(Buffer.alloc(ATTACHMENT_SIZE_MAX + 1));
    });
    expect(silent).toBe(413);
    expect(store.attachments.storedNames()).toEqual([]);
  });

  it("answers 400 without a name, or to a body that is not sent as a file", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const url = `${core.url}/api/attachments`;
    const type = { "content-type": "application/octet-stream" };
    const post = async (more: Record<string, string>): Promise<number> =>
      (await fetch(url, { method: "POST", headers: { ...headers, ...more }, body: "{}" })).status;
    expect(await post(type)).toBe(400);
    expect(await post({ ...type, "x-attachment-name": "%" })).toBe(400);
    expect(await post({ "x-attachment-name": "a", "content-type": "application/json" })).toBe(400);
    expect(store.attachments.storedNames()).toEqual([]);
  });

  it("answers 401 without a session and 403 from another origin, before the body is read", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const url = `${core.url}/api/attachments`;
    const file = { "content-type": "application/octet-stream", "x-attachment-name": "a.log" };
    expect(await statusOfUnfinished(url, { origin: core.url, ...file })).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example", ...file };
    expect(await statusOfUnfinished(url, foreign)).toBe(403);
  });

  it("answers 503 while the store is unavailable, quoting the name nowhere", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    store.attachments.isFailing = true;
    const response = await postAttachment(core.url, headers, "private.txt", Buffer.from("words"));
    expect(response.status).toBe(503);
    expect(JSON.stringify(output.mock.calls)).not.toContain("private");
  });
});
