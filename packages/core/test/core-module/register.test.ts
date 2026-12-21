import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationStore } from "../../src/conversations/conversation-store.ts";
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

  it(
    "keeps the conversations in Postgres, and fails at startup the turns a previous core left",
    async () => {
      postgres = await startPostgres();
      const options = {
        databaseHealth: undefined,
        conversationStore: undefined,
        databaseUrl: postgres.getConnectionUri(),
      };
      core = await startCore(options);
      const input = newConversation();
      await openedStore(core).then((store) => store.create(input));
      await core.close();
      core = await startCore(options);
      const store = await openedStore(core);
      expect(await store.eventsAfter(input.id, 1, 10)).toMatchObject([
        { number: 2, kind: "turn_failed", message: "The core restarted, turn lost." },
      ]);
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
