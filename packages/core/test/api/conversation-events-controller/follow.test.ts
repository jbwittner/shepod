import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationEventsController } from "../../../src/api/conversation-events.controller.ts";
import { EventStream } from "../../../src/conversations/event-stream.ts";
import { InMemoryConversationStore, newConversation } from "../../helpers.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("ConversationEventsController.follow", () => {
  it("keeps no follower and no timer for a browser that left before it is called", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const store = new InMemoryConversationStore();
    const input = newConversation();
    await store.create(input);
    const events = new EventStream();
    const unsubscribe = vi.fn();
    vi.spyOn(events, "subscribe").mockReturnValue(unsubscribe);
    const response = new ServerResponse(new IncomingMessage(new Socket()));
    response.destroy();
    // It may answer an error, which nobody receives.
    await new ConversationEventsController(store, events)
      .follow(input.id, undefined, response)
      .catch(() => {});
    expect(vi.getTimerCount()).toBe(0);
    expect(unsubscribe).toHaveBeenCalled();
  });
});
