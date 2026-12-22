import { describe, expect, it, vi } from "vitest";

import { configurationUnderTest, NEXT_COMMIT } from "../../helpers.ts";

describe("ConfigurationService.onVersion", () => {
  it("tells each new version once it can be used, and nothing when nothing changed", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    const kinds: string[] = [];
    service.onVersion(() => {
      kinds.push(service.resolve("demo").kind);
    });

    await service.check();
    await service.check();
    expect(kinds).toEqual(["ready"]);
    source.commit = NEXT_COMMIT;
    await service.check();
    expect(kinds).toEqual(["ready", "ready"]);
  });

  it("tells the stored version, used while the host is down", async () => {
    const first = configurationUnderTest("{ demo: { profile: base } }");
    await first.service.check();
    const second = configurationUnderTest("{}", {}, first.store);
    second.source.failure = "The Git host cannot be reached.";
    const listener = vi.fn();
    second.service.onVersion(listener);

    await second.service.check();

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
