import { describe, expect, it } from "vitest";

import { draftChoiceOf } from "#lib/new-conversation.ts";

const SAVED = { agentName: "other", pickedModel: "opus" };

describe("draftChoiceOf", () => {
  it("gives the agent and the model chosen on the page", () => {
    const choice = { agentName: "demo", pickedModel: undefined };
    expect(draftChoiceOf(choice, SAVED)).toEqual({ agent: "demo", model: undefined });
  });

  it("gives the saved choice until an agent is chosen, so that a text typed before keeps it", () => {
    const choice = { agentName: undefined, pickedModel: undefined };
    expect(draftChoiceOf(choice, SAVED)).toEqual({ agent: "other", model: "opus" });
  });

  it("gives nothing when nothing was chosen nor saved", () => {
    const choice = { agentName: undefined, pickedModel: undefined };
    expect(draftChoiceOf(choice, undefined)).toEqual({ agent: undefined, model: undefined });
  });
});
