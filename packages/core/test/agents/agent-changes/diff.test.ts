import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { changesUnderTest } from "../../helpers.ts";

describe("AgentChanges.diff", () => {
  it("names the file to the agent, and gives its diff", async () => {
    const { changes, connection, lastRequest } = changesUnderTest();
    const file = { repository: "shop", path: "a.ts" };
    const read = changes.diff("demo", randomUUID(), file);
    const { requestId, file: asked } = lastRequest();
    expect(asked).toEqual(file);
    const diff = { text: "+a", isCut: true };
    const result = { kind: "diff", ...diff } as const;
    changes.receive(connection, { type: "changes_answer", requestId, result });
    expect(await read).toEqual(diff);
  });
});
