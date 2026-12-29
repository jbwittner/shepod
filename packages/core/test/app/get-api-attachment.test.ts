import { randomUUID } from "node:crypto";

import { AttachmentSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { pngOf, postAttachment, type RunningCore, startConversationCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** Starts a core that holds this file, whose URL is given. */
async function startWithFile(
  name: string,
  content: Buffer,
): Promise<{ url: string; core: RunningCore; headers: Record<string, string> }> {
  const { headers, ...started } = await startConversationCore();
  core = started.core;
  const response = await postAttachment(core.url, headers, name, content);
  const { id } = AttachmentSchema.parse(await response.json());
  return { url: `${core.url}/api/attachments/${id}`, core, headers };
}

describe("GET /api/attachments/<id>", () => {
  it("shows an image, before its message is sent, with a policy that lets it run nothing", async () => {
    const image = pngOf(640, 400);
    const { url, headers } = await startWithFile("a.png", image);
    const response = await fetch(url, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(response.headers.get("cache-control")).toBe("private");
    expect(Buffer.from(await response.arrayBuffer()).equals(image)).toBe(true);
  });

  it.each([
    ["page.png", "<!doctype html><script>alert(1)</script>"],
    ["drawing.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ["report.pdf", "%PDF-1.7"],
  ])("has %s saved, whatever it says it is", async (name, content) => {
    const { url, headers } = await startWithFile(name, Buffer.from(content));
    const response = await fetch(url, { headers });
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(await response.text()).toBe(content);
  });

  it("tells with HEAD whether the file is still there", async () => {
    const { url, headers, ...started } = await startWithFile("a.log", Buffer.from("content"));
    const response = await fetch(url, { method: "HEAD", headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("7");
    const gone = `${started.core.url}/api/attachments/${randomUUID()}`;
    expect((await fetch(gone, { method: "HEAD", headers })).status).toBe(404);
  });

  it("answers 404 for an unknown file, 400 for another id and 401 without a session", async () => {
    const { url, headers, ...started } = await startWithFile("a.log", Buffer.from("content"));
    const files = `${started.core.url}/api/attachments`;
    expect((await fetch(`${files}/${randomUUID()}`, { headers })).status).toBe(404);
    expect((await fetch(`${files}/not-a-uuid`, { headers })).status).toBe(400);
    expect((await fetch(url)).status).toBe(401);
  });
});
