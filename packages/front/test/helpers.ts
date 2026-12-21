import type { Fetcher } from "../src/lib/session.ts";

/** A request a fake fetch received: its path, method and body. */
export type SentRequest = { path: string; method: string; body: string | undefined };

/** A fake fetch and the requests it received. */
export type FakeFetch = { fetcher: Fetcher; sent: SentRequest[] };

/** A fetch that answers every request with this status and JSON body, and records what it received. */
export function answering(status: number, body?: unknown): FakeFetch {
  return answeringInTurn([{ status, body }]);
}

/** An answer of a fake fetch: its status and JSON body. */
export type FakeAnswer = { status: number; body?: unknown };

/** A fetch that gives these answers in turn, then repeats the last one, and records what it received. */
export function answeringInTurn(answers: FakeAnswer[]): FakeFetch {
  const sent: SentRequest[] = [];
  const fetcher: Fetcher = (path, init) => {
    let text: string | undefined;
    if (typeof init?.body === "string") {
      text = init.body;
    }
    sent.push({ path, method: init?.method ?? "GET", body: text });
    const answer = answers[Math.min(sent.length, answers.length) - 1] ?? { status: 500 };
    let payload: string | null = null;
    if (answer.body !== undefined) {
      payload = JSON.stringify(answer.body);
    }
    return Promise.resolve(new Response(payload, { status: answer.status }));
  };
  return { fetcher, sent };
}

/** A fetch that fails like a core that cannot be reached. */
export function unreachable(): Fetcher {
  return () => Promise.reject(new TypeError("fetch failed"));
}
