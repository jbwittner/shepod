import { ConversationListSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { newConversation, type RunningCore, startConversationCore, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/conversations", () => {
  it("lists the conversations according to the front-end contract", async () => {
    const started = await startConversationCore();
    core = started.core;
    const input = newConversation({ title: "First" });
    await started.store.create(input);
    const response = await fetch(`${core.url}/api/conversations`, { headers: started.headers });
    expect(response.status).toBe(200);
    expect(ConversationListSchema.parse(await response.json())).toMatchObject({
      conversations: [{ id: input.id, agent: "demo", title: "First", state: "idle" }],
    });
  });

  it("answers 401 without a session", async () => {
    core = await startCore();
    expect((await fetch(`${core.url}/api/conversations`)).status).toBe(401);
  });

  it("answers 503 while the store is unavailable", async () => {
    const started = await startConversationCore();
    core = started.core;
    started.store.failure = "before";
    const response = await fetch(`${core.url}/api/conversations`, { headers: started.headers });
    expect(response.status).toBe(503);
  });
});
