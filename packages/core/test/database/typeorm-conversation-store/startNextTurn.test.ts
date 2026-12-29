import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { TypeormAttachmentStore } from "../../../src/database/typeorm-attachment-store.ts";
import {
  COMMIT,
  newConversation,
  type RunningStore,
  startStore,
  turnAttachment,
  unconnectedStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.startNextTurn", () => {
  it("starts the oldest waiting turn, with its text", async () => {
    const input = newConversation({ text: "First" });
    await running.store.create(input);
    await running.store.addTurn(input.id, randomUUID(), "Second");
    expect(await running.store.startNextTurn(input.id)).toMatchObject({
      turnId: input.turnId,
      text: "First",
      hasHistory: false,
      event: { number: 3, turnId: input.turnId, kind: "turn_started" },
    });
  });

  it("gives the files of the message, also when the turn is given again", async () => {
    const attachment = turnAttachment({ mediaType: "image/png", width: 640, height: 400 });
    const attachments = new TypeormAttachmentStore(running.dataSource);
    await attachments.create(attachment, Buffer.from("image"));
    const input = newConversation({ attachments: [attachment.id] });
    await running.store.create(input);
    const started = await running.store.startNextTurn(input.id);
    expect(started?.attachments).toEqual([attachment]);
    await running.store.requeue(input.id, input.turnId);
    const again = await running.store.startNextTurn(input.id);
    expect(again?.attachments).toEqual([attachment]);
  });

  it("names no file for a message without any", async () => {
    const input = newConversation();
    await running.store.create(input);
    expect(await running.store.startNextTurn(input.id)).not.toHaveProperty("attachments");
  });

  it("records the commit of the turn's configuration, if any", async () => {
    const input = newConversation();
    await running.store.create(input);
    const started = await running.store.startNextTurn(input.id, COMMIT);
    expect(started?.event).toMatchObject({ kind: "turn_started", commit: COMMIT });
    expect((await running.store.eventsAfter(input.id, 1, 1))[0]).toEqual(started?.event);
  });

  it("gives each turn the model of its own message", async () => {
    const input = newConversation({ model: "claude-sonnet-5-6" });
    await running.store.create(input);
    const secondTurn = randomUUID();
    await running.store.addTurn(input.id, secondTurn, "Second");
    expect((await running.store.startNextTurn(input.id))?.model).toBe("claude-sonnet-5-6");
    await running.store.append(input.id, input.turnId, { kind: "completed" });
    const second = await running.store.startNextTurn(input.id);
    expect(second?.turnId).toBe(secondTurn);
    expect(second).not.toHaveProperty("model");
  });

  it("starts one turn when called twice at once", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.addTurn(input.id, randomUUID(), "Second");
    const started = await Promise.all([
      running.store.startNextTurn(input.id),
      running.store.startNextTurn(input.id),
    ]);
    expect(started.filter((turn) => turn !== undefined)).toHaveLength(1);
    expect(await running.store.lastEventNumber(input.id)).toBe(3);
  });

  it("has history only once an earlier turn completed", async () => {
    const input = newConversation();
    await running.store.create(input);
    const secondTurn = randomUUID();
    const thirdTurn = randomUUID();
    await running.store.addTurn(input.id, secondTurn, "Second");
    await running.store.addTurn(input.id, thirdTurn, "Third");
    await running.store.startNextTurn(input.id);
    await running.store.append(input.id, input.turnId, { kind: "stopped" });
    const second = await running.store.startNextTurn(input.id);
    expect(second).toMatchObject({ turnId: secondTurn, hasHistory: false });
    await running.store.append(input.id, secondTurn, { kind: "completed" });
    const third = await running.store.startNextTurn(input.id);
    expect(third).toMatchObject({ turnId: thirdTurn, hasHistory: true });
  });

  it("gives undefined when no turn waits, or for an unknown conversation", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    await running.store.append(input.id, input.turnId, { kind: "completed" });
    expect(await running.store.startNextTurn(input.id)).toBeUndefined();
    expect(await running.store.startNextTurn(randomUUID())).toBeUndefined();
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().startNextTurn(randomUUID())).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
