import { describe, expect, it } from "vitest";

import { FakeCard, questionOf } from "../helpers.ts";

const ONE = [questionOf()];
const SEVERAL = [questionOf(), questionOf({ isMultiple: true })];

describe("ChoiceForm.pick", () => {
  it("sends at once the only choice to make", () => {
    const card = new FakeCard(ONE);
    card.form.pick(0, 1);
    expect(card.sent).toEqual([[[1]]]);
    expect(card.view).toEqual({ selection: [[1]], isSending: true, refusal: undefined });
  });

  it("only selects when there is more to choose", () => {
    const card = new FakeCard(SEVERAL);
    card.form.pick(0, 0);
    card.form.pick(1, 0);
    card.form.pick(1, 1);
    expect(card.view.selection).toEqual([[0], [0, 1]]);
    expect(card.sent).toEqual([]);
  });

  it("changes nothing while the choices are sent, nor once they are taken", async () => {
    const card = new FakeCard(ONE);
    card.form.pick(0, 0);
    card.form.pick(0, 1);
    await card.answer(undefined);
    card.form.pick(0, 1);
    expect(card.view.selection).toEqual([[0]]);
    expect(card.sent).toHaveLength(1);
  });

  it("chooses again after a refusal, which then goes away", async () => {
    const card = new FakeCard(ONE);
    card.form.pick(0, 0);
    await card.answer("The core cannot be reached.");
    card.form.pick(0, 1);
    expect(card.sent).toEqual([[[0]], [[1]]]);
    expect(card.view.refusal).toBeUndefined();
  });
});
