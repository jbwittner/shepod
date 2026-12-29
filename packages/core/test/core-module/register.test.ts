import { Readable } from "node:stream";

import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentTurns } from "../../src/agents/agent-turns.ts";
import { AttachmentStore } from "../../src/attachments/attachment-store.ts";
import { AttachmentsService } from "../../src/attachments/attachments.service.ts";
import { ConversationStore } from "../../src/conversations/conversation-store.ts";
import { ConversationsService } from "../../src/conversations/conversations.service.ts";
import { EventStream } from "../../src/conversations/event-stream.ts";
import {
  InMemoryConversationStore,
  newConversation,
  type RunningCore,
  startCore,
  startPostgres,
} from "../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Longest wait for the core to open its store. */
const OPEN_TIMEOUT_MS = 10_000;

let core: RunningCore | undefined;
let postgres: StartedPostgreSqlContainer | undefined;

afterEach(async () => {
  await core?.close();
  core = undefined;
  await postgres?.stop();
  postgres = undefined;
});

/** The store of this core once it accepts calls, a moment after Postgres first answers. */
async function openedStore(running: RunningCore): Promise<ConversationStore> {
  const store = running.app.get(ConversationStore);
  await vi.waitFor(() => store.list(), { timeout: OPEN_TIMEOUT_MS });
  return store;
}

describe("CoreModule.register", () => {
  it("provides the store it is given, and the events' stream", async () => {
    const conversationStore = new InMemoryConversationStore();
    core = await startCore({ conversationStore });
    expect(core.app.get(ConversationStore)).toBe(conversationStore);
    expect(core.app.get(EventStream)).toBeInstanceOf(EventStream);
  });

  it("provides the conversations' rules on this store, and the agents' turns", async () => {
    const conversationStore = new InMemoryConversationStore();
    const input = newConversation();
    await conversationStore.create(input);
    core = await startCore({ conversationStore });
    expect(await core.app.get(ConversationsService).find(input.id)).toMatchObject({ id: input.id });
    expect(core.app.get(AgentTurns)).toBeInstanceOf(AgentTurns);
  });

  it(
    "keeps in Postgres the conversations, and the messages that a previous core left waiting",
    async () => {
      postgres = await startPostgres();
      const options = {
        databaseHealth: undefined,
        conversationStore: undefined,
        attachmentStore: undefined,
        databaseUrl: postgres.getConnectionUri(),
      };
      core = await startCore(options);
      const opened = await openedStore(core);
      const body = Readable.from([Buffer.from("content")]);
      const { id } = await core.app.get(AttachmentsService).upload("a.log", body);
      const input = newConversation({ attachments: [id] });
      await opened.create(input);
      await core.close();
      core = await startCore(options);
      const store = await openedStore(core);
      expect(await store.nextQueuedTurn(input.id)).toEqual({ turnId: input.turnId });
      expect(await store.lastEventNumber(input.id)).toBe(1);
      const file = await core.app.get(AttachmentStore).readForAgent(id, input.agent);
      expect(file?.content.toString()).toBe("content");
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
