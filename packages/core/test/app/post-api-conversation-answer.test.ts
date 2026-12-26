import { randomUUID } from "node:crypto";

import {
  type AgentEvent,
  type AnswerRequest,
  ConversationSchema,
  type QuestionOutcome,
} from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentTurns } from "../../src/agents/agent-turns.ts";
import type { AgentConnection } from "../../src/agents/registry.ts";
import {
  type ConversationCore,
  postJson,
  questionOf,
  type RunningCore,
  startConversationCore,
} from "../helpers.ts";

/** How a question ends. */
type Outcome = (typeof QuestionOutcome)[keyof typeof QuestionOutcome];

/** A core whose agent waits for an answer, with the URL and the body that give it. */
type AskingCore = ConversationCore & {
  url: string;
  body: AnswerRequest;
  /** Reports this event of the turn, as the agent does. */
  report(event: AgentEvent): void;
};

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** Starts a core whose agent asks a question, which the page can answer. */
async function startAsking(): Promise<AskingCore> {
  const started = await startConversationCore();
  core = started.core;
  const conversations = `${started.core.url}/api/conversations`;
  const response = await postJson(conversations, started.headers, { agent: "demo", text: "Hi" });
  const { id } = ConversationSchema.parse(await response.json());
  await vi.waitFor(() => {
    expect(started.connection.send).toHaveBeenCalledOnce();
  });
  const turnId = started.store.storedEvents(id)[0]?.turnId ?? "";
  const turns = started.core.app.get(AgentTurns);
  let sequence = 0;
  /** Gives this event to the core as if it came from the agent's connection. */
  function report(event: AgentEvent): void {
    sequence += 1;
    turns.receive(started.connection, { type: "turn_event", turnId, sequence, event });
  }
  const questionId = randomUUID();
  report({ kind: "question_asked", questionId, questions: [questionOf()] });
  const body: AnswerRequest = {
    turnId,
    questionId,
    reply: { kind: "choices", choices: [[0]] },
  };
  return { ...started, url: `${conversations}/${id}/answer`, body, report };
}

/** Has the agent close its question with this outcome as soon as it receives an answer. */
function closeOnAnswer({ connection, body, report }: AskingCore, outcome: Outcome): void {
  vi.mocked(connection.send).mockImplementation((message) => {
    if (message.type === "question_answer") {
      report({ kind: "question_closed", questionId: body.questionId, outcome });
    }
  });
}

/** The replies that this connection received, among all the messages of the core. */
function answersTo(connection: AgentConnection): unknown[] {
  const messages = vi.mocked(connection.send).mock.calls.map(([message]) => message);
  return messages.filter((message) => message.type === "question_answer");
}

describe("POST /api/conversations/<id>/answer", () => {
  it("answers 202 once the agent took the reply, whatever the case of the ids", async () => {
    const asking = await startAsking();
    closeOnAnswer(asking, "answered");
    const { connection, headers, url, body } = asking;
    const upperCaseUrl = url.replace(/[^/]+(?=\/answer$)/, (id) => id.toUpperCase());
    const upperCaseBody = {
      ...body,
      turnId: body.turnId.toUpperCase(),
      questionId: body.questionId.toUpperCase(),
    };
    expect((await postJson(upperCaseUrl, headers, upperCaseBody)).status).toBe(202);
    expect(answersTo(connection)).toEqual([{ type: "question_answer", ...body }]);
  });

  it("answers 409 when the agent closed the question before the reply", async () => {
    const asking = await startAsking();
    closeOnAnswer(asking, "timed_out");
    const response = await postJson(asking.url, asking.headers, asking.body);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: "question_closed",
      message: "The agent no longer waits for this answer.",
    });
  });

  it("answers 400 to an invalid body or id, or to choices that do not fit the question", async () => {
    const { connection, headers, url, body, ...started } = await startAsking();
    expect((await postJson(url, headers, {})).status).toBe(400);
    expect((await postJson(url, headers, { ...body, questionId: "not-a-uuid" })).status).toBe(400);
    const unfit = { ...body, reply: { kind: "choices", choices: [[2]] } };
    expect((await postJson(url, headers, unfit)).status).toBe(400);
    const invalidUrl = `${started.core.url}/api/conversations/not-a-uuid/answer`;
    expect((await postJson(invalidUrl, headers, body)).status).toBe(400);
    expect(answersTo(connection)).toEqual([]);
  });

  it("answers 404 for an unknown conversation", async () => {
    const { headers, body, ...started } = await startAsking();
    const url = `${started.core.url}/api/conversations/${randomUUID()}/answer`;
    expect((await postJson(url, headers, body)).status).toBe(404);
  });

  it("answers 401 without a session and 403 from another origin, and sends nothing", async () => {
    const { connection, headers, url, body, ...started } = await startAsking();
    expect((await postJson(url, { origin: started.core.url }, body)).status).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example" };
    expect((await postJson(url, foreign, body)).status).toBe(403);
    expect(answersTo(connection)).toEqual([]);
  });
});
