import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  answering,
  answeringInTurn,
  ASKING_TURN,
  CONVERSATION_ID,
  conversationOf,
  eventOf,
  FakeConversationPage,
  FIRST_TURN,
  QUESTION_ID,
  RUNNING_TURN,
  unreachable,
  viewOf,
} from "../helpers.ts";

const RETRY_DELAY_MS = 3_000;

describe("OpenConversation.follow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the events of a frame together, and asks for one frame at a time", () => {
    const shown = new FakeConversationPage(unreachable());
    shown.conversation.follow();
    expect(shown.source.path).toBe(`/api/conversations/${CONVERSATION_ID}/events`);
    for (const [index, content] of RUNNING_TURN.entries()) {
      shown.source.send(index + 1, eventOf(index + 1, content));
    }
    expect(shown.frames.size).toBe(1);
    expect(shown.page.view.turns).toEqual([]);
    shown.drawFrame();
    expect(shown.page.view).toEqual(viewOf(RUNNING_TURN));
    expect(shown.frames.size).toBe(0);
  });

  it("asks for no frame when the stream gives again what is shown", () => {
    const shown = new FakeConversationPage(unreachable());
    shown.followWith(RUNNING_TURN);
    const { view } = shown.page;
    for (const [index, content] of RUNNING_TURN.entries()) {
      shown.source.send(index + 1, eventOf(index + 1, content));
    }
    expect(shown.frames.size).toBe(0);
    expect(shown.page.view).toBe(view);
  });

  it("reads the lists again when a turn or a question began or ended, not for a text", () => {
    const shown = new FakeConversationPage(unreachable());
    shown.followWith(ASKING_TURN.slice(0, 1));
    const counts: number[] = [];
    const contents = [
      ...ASKING_TURN.slice(1),
      { kind: "text", turnId: FIRST_TURN, text: "Working" } as const,
      {
        kind: "question_closed",
        turnId: FIRST_TURN,
        questionId: QUESTION_ID,
        outcome: "timed_out",
      } as const,
      { kind: "turn_completed", turnId: FIRST_TURN } as const,
    ];
    for (const [index, content] of contents.entries()) {
      const before = shown.workspace.refreshCount;
      shown.source.send(index + 2, eventOf(index + 2, content));
      shown.drawFrame();
      counts.push(shown.workspace.refreshCount - before);
    }
    expect(counts).toEqual([1, 1, 0, 1, 1]);
  });

  it("shows how the stream goes, and reads the lists again only when that changes", () => {
    const shown = new FakeConversationPage(unreachable());
    shown.conversation.follow();
    shown.source.open();
    shown.source.open();
    expect(shown.page.status).toBe("open");
    expect(shown.workspace.refreshCount).toBe(1);
    shown.source.drop();
    expect(shown.page.status).toBe("reconnecting");
    expect(shown.workspace.refreshCount).toBe(2);
  });

  it("reads the conversation itself once the stream is open, when the lists do not hold it", async () => {
    const conversation = conversationOf({ title: "An old one" });
    const core = answering(200, conversation);
    const shown = new FakeConversationPage(core.fetcher);
    shown.workspace.conversations = [];
    shown.conversation.follow();
    expect(core.sent).toEqual([]);
    shown.source.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(core.sent.map(({ path }) => path)).toEqual([`/api/conversations/${CONVERSATION_ID}`]);
    expect(shown.page.read).toEqual(conversation);
  });

  it("leaves for the sign-in page once the session has ended", async () => {
    const shown = new FakeConversationPage(answering(401).fetcher);
    shown.conversation.follow();
    shown.source.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(shown.workspace.leaveCount).toBe(1);
  });

  it("says that the core does not know the conversation", async () => {
    const session = { status: 200, body: { actor: { name: "owner" } } };
    const shown = new FakeConversationPage(answeringInTurn([session, { status: 404 }]).fetcher);
    shown.conversation.follow();
    expect(shown.page.isNotFound).toBe(false);
    shown.source.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(shown.page.isNotFound).toBe(true);
  });

  it("cancels its frame and closes its stream once the page left", async () => {
    const shown = new FakeConversationPage(unreachable());
    const close = shown.followWith(RUNNING_TURN);
    shown.source.send(3, eventOf(3, { kind: "text", turnId: FIRST_TURN, text: "Late" }));
    expect(shown.frames.size).toBe(1);
    close();
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(shown.frames.size).toBe(0);
    expect(shown.source.readyState).toBe(2);
    expect(shown.page.view).toEqual(viewOf(RUNNING_TURN));
  });
});
