import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

/** Longest wait for the cancels when the service closes. */
const CLOSING_WRITES_TIMEOUT_MS = 5000;

let tested: ServiceUnderTest;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  tested = serviceUnderTest();
});

afterEach(() => {
  tested.service.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Creates a conversation whose agent runs "One", while "Two" waits; gives its id. */
async function startWithOneWaiting(): Promise<string> {
  const { id } = await tested.service.create("demo", "One");
  await tested.service.addTurn(id, "Two");
  await settle();
  return id;
}

/** Holds the next call of this method of the store; gives what lets it go on. */
function holdNext(method: "cancelWaiting" | "cancelQueued" | "requestStop"): () => void {
  const released = Promise.withResolvers<undefined>();
  const call = tested.store[method].bind(tested.store) as (...values: string[]) => Promise<never>;
  vi.spyOn(tested.store, method).mockImplementationOnce(async (...values: string[]) => {
    await released.promise;
    return call(...values);
  });
  return () => {
    released.resolve(undefined);
  };
}

/** Closes the service, then waits for its cancels; gives what says whether that wait has ended. */
function closeAndFinish(): () => boolean {
  let isFinished = false;
  tested.service.close();
  void tested.service.finishCancels().then(() => {
    isFinished = true;
  });
  return () => isFinished;
}

describe("ConversationsService.finishCancels", () => {
  it.each(["cancelWaiting", "requestStop"] as const)(
    "waits for the %s of a stop accepted just before the service closed",
    async (method) => {
      const id = await startWithOneWaiting();
      const release = holdNext(method);
      const { turnId } = tested.gateway.turnAt(0).turn;
      const stopping = tested.service.stop(id, turnId);
      const isFinished = closeAndFinish();
      await settle();
      expect(isFinished()).toBe(false);
      release();
      await settle();
      expect(isFinished()).toBe(true);
      await stopping;
      expect(vi.getTimerCount()).toBe(0);
      const next = serviceUnderTest(tested.store);
      expect(next.gateway.followed[0]?.turn.isStopRequested).toBe(true);
      next.gateway.followed[0]?.listener.onEvent({ kind: "stopped" });
      await settle();
      expect(next.gateway.given).toEqual([]);
    },
  );

  it("waits for a message being cancelled, and for a stop asked meanwhile", async () => {
    const id = await startWithOneWaiting();
    await tested.service.addTurn(id, "Three");
    const waitingId = tested.store.storedEvents(id).at(-1)?.turnId ?? "";
    const releaseCancel = holdNext("cancelQueued");
    const cancelling = tested.service.cancel(id, waitingId);
    const isFinished = closeAndFinish();
    await settle();
    const releaseStop = holdNext("cancelWaiting");
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    releaseCancel();
    await cancelling;
    await settle();
    expect(isFinished()).toBe(false);
    releaseStop();
    await settle();
    expect(isFinished()).toBe(true);
    const kinds = tested.store.storedEvents(id).map(({ kind }) => kind);
    expect(kinds.slice(-2)).toEqual(["turn_cancelled", "turn_cancelled"]);
  });

  it("keeps the stop of a turn that was starting, and starts nothing after it", async () => {
    const startNextTurn = tested.store.startNextTurn.bind(tested.store);
    const released = Promise.withResolvers<undefined>();
    vi.spyOn(tested.store, "startNextTurn").mockImplementationOnce(async (...call) => {
      const started = await startNextTurn(...call);
      await released.promise;
      return started;
    });
    const { id } = await tested.service.create("demo", "One");
    const adding = tested.service.addTurn(id, "Two");
    await settle();
    await tested.service.stop(id, tested.store.storedEvents(id)[0]?.turnId ?? "");
    const isFinished = closeAndFinish();
    released.resolve(undefined);
    await adding;
    await settle();
    expect(isFinished()).toBe(true);
    expect(tested.gateway.given).toEqual([]);
    const next = serviceUnderTest(tested.store);
    expect(next.gateway.followed[0]?.turn.isStopRequested).toBe(true);
    next.gateway.followed[0]?.listener.onEvent({ kind: "stopped" });
    await settle();
    expect(next.gateway.given).toEqual([]);
  });

  it("gives up in time when the database never answers", async () => {
    const id = await startWithOneWaiting();
    holdNext("cancelWaiting");
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    const isFinished = closeAndFinish();
    await vi.advanceTimersByTimeAsync(CLOSING_WRITES_TIMEOUT_MS - 1);
    expect(isFinished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isFinished()).toBe(true);
  });

  it("ends at once while the database is away, and fails no turn", async () => {
    const id = await startWithOneWaiting();
    tested.store.failure = "before";
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    await settle();
    const isFinished = closeAndFinish();
    await settle();
    expect(isFinished()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it("does not wait when no cancel was asked", async () => {
    await startWithOneWaiting();
    const isFinished = closeAndFinish();
    await settle();
    expect(isFinished()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
