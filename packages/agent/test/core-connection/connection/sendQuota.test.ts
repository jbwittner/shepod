import type { QuotaReading } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CoreConnection } from "../../../src/core-connection/connection.ts";
import { connectionTo, DEMO_HELLO, type FakeCore, startFakeCore } from "../../helpers.ts";

const READING: QuotaReading = {
  account: "a".repeat(64),
  windows: [{ minutes: 300, usedPercent: 42 }],
};

let core: FakeCore | undefined;
let connection: CoreConnection | undefined;

afterEach(async () => {
  connection?.stop();
  await core?.close();
  core = undefined;
  connection = undefined;
});

describe("CoreConnection.sendQuota", () => {
  it("sends nothing before the welcome, then the reading, then nothing once stopped", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    expect(connection.sendQuota(READING)).toBe(false);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });

    expect(connection.sendQuota(READING)).toBe(true);
    await vi.waitFor(() => {
      expect(core?.received).toEqual([DEMO_HELLO, { type: "quota_update", ...READING }]);
    });
    connection.stop();
    expect(connection.sendQuota(READING)).toBe(false);
  });
});
