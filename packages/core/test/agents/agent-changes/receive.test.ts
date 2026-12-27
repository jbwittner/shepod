import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { changesUnderTest, NO_CHANGES } from "../../helpers.ts";

describe("AgentChanges.receive", () => {
  it("gives each request its own answer, whatever their order, and ignores an unknown one", async () => {
    const { changes, connection, lastRequest } = changesUnderTest();
    const first = changes.list("demo", randomUUID());
    const firstId = lastRequest().requestId;
    const second = changes.list("demo", randomUUID());
    const secondId = lastRequest().requestId;
    const result = { kind: "list", ...NO_CHANGES } as const;
    const type = "changes_answer";
    changes.receive(connection, { type, requestId: randomUUID(), result });
    const looseFiles = ["second"];
    changes.receive(connection, { type, requestId: secondId, result: { ...result, looseFiles } });
    changes.receive(connection, { type, requestId: firstId, result });
    expect((await first).looseFiles).toEqual(["notes.md"]);
    expect((await second).looseFiles).toEqual(looseFiles);
  });
});
