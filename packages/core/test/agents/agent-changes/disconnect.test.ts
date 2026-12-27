import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { changesUnderTest, fakeConnection, lastChangesRequest, NO_CHANGES } from "../../helpers.ts";

describe("AgentChanges.disconnect", () => {
  it("ends at once the requests of this connection only", async () => {
    const { changes, connection, registry } = changesUnderTest();
    const lost = changes.list("demo", randomUUID());
    registry.release("demo", connection);
    const next = fakeConnection("i1");
    registry.accept("demo", next);
    const kept = changes.list("demo", randomUUID());
    changes.disconnect(connection);
    await expect(lost).rejects.toMatchObject({ reason: { code: "agent_offline" } });
    const { requestId } = lastChangesRequest(next);
    const result = { kind: "list", ...NO_CHANGES } as const;
    changes.receive(next, { type: "changes_answer", requestId, result });
    expect(await kept).toEqual(NO_CHANGES);
  });
});
