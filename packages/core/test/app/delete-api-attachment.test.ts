import { AttachmentSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { postAttachment, postJson, type RunningCore, startConversationCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("DELETE /api/attachments/<id>", () => {
  it("removes a file that no message has, once", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const sent = await postAttachment(core.url, headers, "a.log", Buffer.from("content"));
    const { id } = AttachmentSchema.parse(await sent.json());
    const url = `${core.url}/api/attachments/${id}`;
    expect((await fetch(url, { method: "DELETE", headers })).status).toBe(204);
    expect(store.attachments.storedNames()).toEqual([]);
    expect((await fetch(url, { method: "DELETE", headers })).status).toBe(404);
  });

  it("answers 404 for the file of a message, which stays", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const sent = await postAttachment(core.url, headers, "a.log", Buffer.from("content"));
    const { id } = AttachmentSchema.parse(await sent.json());
    const body = { agent: "demo", text: "See it", attachments: [id] };
    expect((await postJson(`${core.url}/api/conversations`, headers, body)).status).toBe(201);
    const url = `${core.url}/api/attachments/${id}`;
    expect((await fetch(url, { method: "DELETE", headers })).status).toBe(404);
    expect(store.attachments.storedNames()).toEqual(["a.log"]);
  });

  it("answers 401 without a session", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const url = `${core.url}/api/attachments/7c9e6679-7425-40de-944b-e07fc1f90ae7`;
    expect((await fetch(url, { method: "DELETE", headers: { origin: core.url } })).status).toBe(
      401,
    );
    expect((await fetch(url, { method: "DELETE", headers })).status).toBe(404);
  });
});
