import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isDatabaseReady } from "../../src/database.ts";
import { closedPort, startSilentServer } from "../helpers.ts";

/** A short timeout in seconds, so that the test of a silent server stays fast. */
const TEST_TIMEOUT_SECONDS = 0.2;

/** Writes a database_url file holding this text, and returns its path. */
function urlFile(text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "shepod-database-")), "database_url");
  writeFileSync(file, text);
  return file;
}

describe("isDatabaseReady", () => {
  it("is false when the database_url file is missing", async () => {
    const missing = join(mkdtempSync(join(tmpdir(), "shepod-database-")), "database_url");
    expect(await isDatabaseReady(missing, TEST_TIMEOUT_SECONDS)).toBe(false);
  });

  it("is false when the database_url file is empty", async () => {
    expect(await isDatabaseReady(urlFile("\n"), TEST_TIMEOUT_SECONDS)).toBe(false);
  });

  it("is false when nothing listens on the database's port", async () => {
    const port = await closedPort();
    const file = urlFile(`postgres://shepod:secret@127.0.0.1:${port}/shepod\n`);
    expect(await isDatabaseReady(file, TEST_TIMEOUT_SECONDS)).toBe(false);
  });

  it("is false within the timeout when the server accepts but never answers", async () => {
    const silent = await startSilentServer();
    const file = urlFile(`postgres://shepod:secret@127.0.0.1:${silent.port}/shepod\n`);
    const startedAt = Date.now();
    const isReady = await isDatabaseReady(file, TEST_TIMEOUT_SECONDS);
    const elapsed = Date.now() - startedAt;
    silent.close();
    expect(isReady).toBe(false);
    expect(elapsed).toBeLessThan(TEST_TIMEOUT_SECONDS * 1000 * 5);
  });
});
