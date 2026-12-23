import { describe, expect, it } from "vitest";

import { replyText } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

describe("replyText", () => {
  it("gives a written message as it is", () => {
    const reply = { kind: "message", text: "Green,\nplease." } as const;
    expect(replyText([questionOf()], reply)).toBe("Green,\nplease.");
  });

  it("gives the choice alone when there is one question", () => {
    expect(replyText([questionOf()], { kind: "choices", choices: [["Red"]] })).toBe("Red");
  });

  it("gives every choice of a question that takes several", () => {
    const questions = [questionOf({ isMultiple: true })];
    const reply = { kind: "choices" as const, choices: [["Red", "Blue"]] };
    expect(replyText(questions, reply)).toBe("Red, Blue");
  });

  it("gives one line for each of several questions, after its header if it has one", () => {
    const questions = [questionOf(), questionOf({ header: "Size" }), questionOf({ header: "" })];
    const reply = { kind: "choices" as const, choices: [["Red"], ["Large", "Small"], ["Blue"]] };
    expect(replyText(questions, reply)).toBe("Color: Red\nSize: Large, Small\nBlue");
  });
});
