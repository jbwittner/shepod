import { describe, expect, it } from "vitest";

import { waitFor } from "../../wait.ts";

/** The bounds of the tests: short, but enough for a few reads. */
const BOUNDS = { timeoutMs: 200, delayMs: 5 };

describe("waitFor", () => {
  it("gives the first value read, without reading again", async () => {
    const answers = [undefined, undefined, "first", "second"];

    await expect(waitFor(() => answers.shift(), BOUNDS)).resolves.toBe("first");
    expect(answers).toEqual(["second"]);
  });

  it("reads again after a failure, as when a file is not completely written", async () => {
    let count = 0;
    /** Fails twice, then answers. */
    function read(): Promise<string> {
      count += 1;
      if (count < 3) {
        throw new Error("half a file");
      }
      return Promise.resolve("whole");
    }

    await expect(waitFor(read, BOUNDS)).resolves.toBe("whole");
    expect(count).toBe(3);
  });

  it("gives undefined when nothing came in time", async () => {
    await expect(waitFor(() => undefined, BOUNDS)).resolves.toBeUndefined();
  });

  it("gives undefined when every read fails", async () => {
    await expect(waitFor(() => Promise.reject(new Error("no")), BOUNDS)).resolves.toBeUndefined();
  });

  it("reads once at least, even without any time", async () => {
    await expect(waitFor(() => "there", { timeoutMs: 0, delayMs: 5 })).resolves.toBe("there");
  });
});
