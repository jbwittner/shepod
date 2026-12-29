import { AGENT_MODELS_MAX, type AgentModel, AgentUpdateSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { listModels } from "../../../src/drivers/codex-account.ts";
import { type FakeAnswer, fakeAppServer, temporaryHome } from "../../helpers.ts";

/** A model as Codex describes it, reduced to what is read and a field that is not. */
function codexModel(model: string, efforts: string[], hidden = false): Record<string, unknown> {
  const supportedReasoningEfforts = efforts.map((reasoningEffort) => ({ reasoningEffort }));
  return { id: model, model, hidden, supportedReasoningEfforts, displayName: model.toUpperCase() };
}

/** The efforts of the first model that the prototype listed. */
const ALL_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];

/** Lists the models of a Codex that answers so. */
async function list(answer: FakeAnswer): Promise<{ models: AgentModel[]; cursors: unknown[] }> {
  const codex = fakeAppServer({ "model/list": answer });
  const { client } = await codex.startCodex(temporaryHome());
  const models = await listModels(client);
  return { models, cursors: codex.requests.map(({ params }) => params) };
}

describe("listModels", () => {
  it("keeps the efforts of Shepod, and what the contract accepts", async () => {
    const { models } = await list(() => ({
      data: [codexModel("gpt-6.3-astra", ALL_EFFORTS), codexModel("gpt-6.2-sol", ["low", "ultra"])],
      nextCursor: null,
    }));
    expect(models).toEqual([
      { name: "gpt-6.3-astra", efforts: ["low", "medium", "high", "xhigh", "max"] },
      { name: "gpt-6.2-sol", efforts: ["low"] },
    ]);
    const update = { type: "agent_update", missing: [], models };
    expect(AgentUpdateSchema.safeParse(update).success).toBe(true);
  });

  it("tells the models that take text only, and only those", async () => {
    const { models } = await list(() => ({
      data: [
        { ...codexModel("gpt-6.3", []), inputModalities: ["text", "image"] },
        { ...codexModel("gpt-6.2", []), inputModalities: ["text"] },
      ],
      nextCursor: null,
    }));
    expect(models).toEqual([
      { name: "gpt-6.3", efforts: [] },
      { name: "gpt-6.2", efforts: [], isTextOnly: true },
    ]);
  });

  it("leaves out the hidden models, those of others, and what it cannot read", async () => {
    const { models } = await list(() => ({
      data: [
        codexModel("gpt-6.1", ["low"], true),
        codexModel("codex-auto-review", ["low"]),
        codexModel(`gpt-6-${"a".repeat(1_000)}`, ["low"]),
        { model: "gpt-6.0" },
        codexModel("gpt-6.3-astra", ["low"]),
      ],
      nextCursor: null,
    }));
    expect(models.map(({ name }) => name)).toEqual(["gpt-6.3-astra"]);
  });

  it("reads every page", async () => {
    const { models, cursors } = await list((params) => {
      let page = { data: [codexModel("gpt-6.3", ["low"])], nextCursor: "next" as string | null };
      if ((params as { cursor: unknown }).cursor === "next") {
        page = { data: [codexModel("gpt-6.2", ["low"])], nextCursor: null };
      }
      return page;
    });
    expect(models.map(({ name }) => name)).toEqual(["gpt-6.3", "gpt-6.2"]);
    expect(cursors).toEqual([{ cursor: null }, { cursor: "next" }]);
  });

  it("ends although Codex always gives another page, and names each model once", async () => {
    const { models } = await list(() => ({
      data: [codexModel("gpt-6.3", ["low"])],
      nextCursor: "again",
    }));
    expect(models).toHaveLength(1);
  });

  it("keeps no more models than the contract takes", async () => {
    const data = Array.from({ length: AGENT_MODELS_MAX + 1 }, (_, index) =>
      codexModel(`gpt-6.${String(index)}`, ["low"]),
    );
    const { models } = await list(() => ({ data, nextCursor: null }));
    expect(models).toHaveLength(AGENT_MODELS_MAX);
  });

  it("rejects when a page is refused or cannot be read", async () => {
    await expect(
      list(() => {
        throw new Error("no network");
      }),
    ).rejects.toThrow("no network");
    await expect(list(() => ({}))).rejects.toThrow();
  });
});
