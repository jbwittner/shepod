import { describe, expect, it } from "vitest";

import { parseDraft } from "../../src/lib/draft-store.ts";
import { attachmentOf } from "../helpers.ts";

describe("parseDraft", () => {
  it("gives the text, the date, the model and the agent", () => {
    const saved = '{"text":"Hello","savedAt":5,"model":"opus","agent":"demo"}';
    expect(parseDraft(saved)).toEqual({
      text: "Hello",
      savedAt: 5,
      model: "opus",
      agent: "demo",
    });
  });

  it("gives no model nor agent when none was saved", () => {
    expect(parseDraft('{"text":"Hello","savedAt":5}')).toStrictEqual({ text: "Hello", savedAt: 5 });
  });

  it("gives the files, or the text alone when one of them is damaged", () => {
    const attachments = [attachmentOf()];
    const saved = { text: "Hello", savedAt: 5, attachments };
    expect(parseDraft(JSON.stringify(saved))).toEqual(saved);
    const damaged = { ...saved, attachments: [...attachments, { id: "1" }] };
    expect(parseDraft(JSON.stringify(damaged))).toStrictEqual({ text: "Hello", savedAt: 5 });
  });

  it("ignores a field that it does not know", () => {
    expect(parseDraft('{"text":"Hello","savedAt":5,"color":"red"}')).toStrictEqual({
      text: "Hello",
      savedAt: 5,
    });
  });

  it("gives an empty text, by which a tab learns that another one removed the draft", () => {
    expect(parseDraft('{"text":"","savedAt":0}')).toStrictEqual({ text: "", savedAt: 0 });
  });

  it.each([
    ["nothing", null],
    ["a cut text", "{"],
    ["null", "null"],
    ["a list", "[]"],
    ["a text that is a number", '{"text":1,"savedAt":1}'],
    ["no date", '{"text":"Hello"}'],
    ["a date without end", '{"text":"Hello","savedAt":1e999}'],
    ["a model that is a number", '{"text":"Hello","savedAt":1,"model":1}'],
    ["an agent that is a number", '{"text":"Hello","savedAt":1,"agent":1}'],
  ])("reads %s as no draft", (_case, saved) => {
    expect(parseDraft(saved)).toBeUndefined();
  });
});
