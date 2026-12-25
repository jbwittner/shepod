import { describe, expect, it } from "vitest";

import { FakeCard, questionOf } from "../helpers.ts";

const SEVERAL = [questionOf(), questionOf()];

/** A card with a choice for both of its questions. */
function completeCard(): FakeCard {
  const card = new FakeCard(SEVERAL);
  card.form.pick(0, 0);
  card.form.pick(1, 1);
  return card;
}

describe("ChoiceForm.send", () => {
  it("sends nothing until every question has a choice", async () => {
    const card = new FakeCard(SEVERAL);
    card.form.pick(0, 0);
    await card.form.send();
    expect(card.sent).toEqual([]);
    expect(card.view.isSending).toBe(false);
  });

  it("sends once, and keeps waiting once the choices are taken: the question then ends", async () => {
    const card = completeCard();
    void card.form.send();
    void card.form.send();
    expect(card.sent).toEqual([[[0], [1]]]);
    await card.answer(undefined);
    expect(card.view.isSending).toBe(true);
    void card.form.send();
    expect(card.sent).toHaveLength(1);
  });

  it("says why the choices were refused, keeps them, and can send them again", async () => {
    const card = completeCard();
    void card.form.send();
    await card.answer("The core cannot be reached.");
    const refusal = "The core cannot be reached.";
    expect(card.view).toEqual({ selection: [[0], [1]], isSending: false, refusal });
    void card.form.send();
    expect(card.view.refusal).toBeUndefined();
    expect(card.sent).toHaveLength(2);
  });
});
