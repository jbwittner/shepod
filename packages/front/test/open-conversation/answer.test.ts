import type { QuestionReply } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import {
  answering,
  answeringInTurn,
  ASKING_TURN,
  CONVERSATION_ID,
  eventOf,
  FakeConversationPage,
  FIRST_TURN,
  NEXT_QUESTION_ID,
  OTHER_CONVERSATION_ID,
  QUESTION_ID,
  questionOf,
  RUNNING_TURN,
  SlowCore,
} from "../helpers.ts";

const ANSWER_PATH = `/api/conversations/${CONVERSATION_ID}/answer`;
const OTHER_ANSWER_PATH = `/api/conversations/${OTHER_CONVERSATION_ID}/answer`;
const RED: QuestionReply = { kind: "choices", choices: [[0]] };
const ON_ITS_WAY = "Your answer is already on its way.";
const CLOSED = "The agent no longer waits for this answer.";
const TOO_LATE = { code: "question_closed", message: "The wait is over." };

describe("OpenConversation.answer", () => {
  it("answers the open question, then shows the end and reads the lists", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(ASKING_TURN);
    const refreshesBefore = shown.workspace.refreshCount;
    expect(await shown.conversation.answer(RED)).toBeUndefined();
    const body = JSON.stringify({ turnId: FIRST_TURN, questionId: QUESTION_ID, reply: RED });
    expect(core.sent).toEqual([{ path: ANSWER_PATH, method: "POST", body }]);
    expect(shown.takenCount).toBe(1);
    expect(shown.workspace.refreshCount).toBe(refreshesBefore + 1);
  });

  it("sends nothing when no question is open", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(RUNNING_TURN);
    expect(await shown.conversation.answer(RED)).toBe(CLOSED);
    expect(core.sent).toEqual([]);
  });

  it("answers once: neither while the answer is on its way, nor once it is taken", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(ASKING_TURN);
    const first = shown.conversation.answer(RED);
    expect(await shown.conversation.answer(RED)).toBe(ON_ITS_WAY);
    await core.answer(ANSWER_PATH, {}, "oldest", 202);
    expect(await first).toBeUndefined();
    expect(await shown.conversation.answer(RED)).toBe(ON_ITS_WAY);
  });

  it("can answer again after a refusal", async () => {
    const core = answeringInTurn([{ status: 409, body: TOO_LATE }, { status: 202 }]);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(ASKING_TURN);
    expect(await shown.conversation.answer(RED)).toBe("The wait is over.");
    expect(shown.takenCount).toBe(0);
    expect(await shown.conversation.answer(RED)).toBeUndefined();
  });

  it("keeps the answer to the next question when the previous one is refused late", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(ASKING_TURN);
    const late = shown.conversation.answer(RED);
    const { source } = shown;
    const turnId = FIRST_TURN;
    source.send(
      4,
      eventOf(4, {
        kind: "question_closed",
        turnId,
        questionId: QUESTION_ID,
        outcome: "timed_out",
      }),
    );
    source.send(
      5,
      eventOf(5, {
        kind: "question_asked",
        turnId,
        questionId: NEXT_QUESTION_ID,
        questions: [questionOf()],
      }),
    );
    shown.drawFrame();
    const next = shown.conversation.answer(RED);
    await core.answer(ANSWER_PATH, TOO_LATE, "oldest", 409);
    expect(await late).toBe("The wait is over.");
    expect(await shown.conversation.answer(RED)).toBe(ON_ITS_WAY);
    await core.answer(ANSWER_PATH, {}, "oldest", 202);
    expect(await next).toBeUndefined();
  });

  it("does not hold back the next conversation when its reply comes after the user changed", async () => {
    const core = new SlowCore();
    const left = new FakeConversationPage(core.fetcher);
    const close = left.followWith(ASKING_TURN);
    const late = left.conversation.answer(RED);
    close();
    const next = new FakeConversationPage(core.fetcher, OTHER_CONVERSATION_ID);
    next.followWith(ASKING_TURN);
    const { page } = next;
    await core.answer(ANSWER_PATH, {}, "oldest", 202);
    expect(await late).toBeUndefined();
    expect(next.page).toBe(page);
    expect(next.takenCount).toBe(0);
    const answer = next.conversation.answer(RED);
    await core.answer(OTHER_ANSWER_PATH, {}, "oldest", 202);
    expect(await answer).toBeUndefined();
  });
});
