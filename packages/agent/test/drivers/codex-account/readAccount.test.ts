import { describe, expect, it } from "vitest";

import { readAccount } from "../../../src/drivers/codex-account.ts";
import { fakeAppServer, temporaryHome } from "../../helpers.ts";

/** Asks a Codex that gives this answer. */
async function read(answer: unknown): Promise<string> {
  const codex = fakeAppServer({ "account/read": () => answer });
  const { client } = await codex.startCodex(temporaryHome());
  return readAccount(client, false, 1_000);
}

describe("readAccount", () => {
  it("tells apart ChatGPT, another login and none", async () => {
    expect(await read({ account: { type: "chatgpt", email: null } })).toBe("confirmed");
    expect(await read({ account: { type: "apiKey" } })).toBe("other");
    expect(await read({ account: null })).toBe("none");
  });

  it("rejects an answer that it cannot read, which is no missing login", async () => {
    await expect(read({})).rejects.toThrow();
    await expect(read(null)).rejects.toThrow();
  });

  it("asks for a renewal only when it is told to", async () => {
    const codex = fakeAppServer({ "account/read": () => ({ account: null }) });
    const { client } = await codex.startCodex(temporaryHome());
    await readAccount(client, false, 1_000);
    await readAccount(client, true, 1_000);
    expect(codex.requests.map(({ params }) => params)).toEqual([
      { refreshToken: false },
      { refreshToken: true },
    ]);
  });
});
