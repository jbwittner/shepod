import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { DiskLock } from "../../../src/config/disk-lock.ts";
import { holdDiskLockElsewhere, temporaryHome } from "../../helpers.ts";

/** A lock on this home, freed at the end of the test. */
function lockOn(home: string): DiskLock {
  const lock = new DiskLock(home);
  onTestFinished(() => {
    lock.release();
  });
  return lock;
}

describe("DiskLock.tryLock", () => {
  it("takes the lock of a free disk, and keeps saying so to its holder", () => {
    const lock = lockOn(temporaryHome());
    expect(lock.tryLock()).toBe(true);
    expect(lock.tryLock()).toBe(true);
  });

  it("refuses a second lock on the same home, as often as it asks", () => {
    const home = temporaryHome();
    lockOn(home).tryLock();
    const second = lockOn(home);
    expect(second.tryLock()).toBe(false);
    expect(second.tryLock()).toBe(false);
  });

  it("takes the lock once the first holder released it", () => {
    const home = temporaryHome();
    const first = lockOn(home);
    const second = lockOn(home);
    first.tryLock();
    expect(second.tryLock()).toBe(false);
    first.release();
    expect(second.tryLock()).toBe(true);
  });

  it("is refused while another process holds it, and takes it once that one is killed", async () => {
    const home = temporaryHome();
    const holder = await holdDiskLockElsewhere(home);
    const lock = lockOn(home);
    expect(lock.tryLock()).toBe(false);
    await holder.kill();
    expect(lock.tryLock()).toBe(true);
  });

  it("is false when the folder cannot be written", () => {
    const home = temporaryHome();
    chmodSync(home, 0o500);
    expect(lockOn(home).tryLock()).toBe(false);
  });

  // SQLite would open such a file for reading only, and give the lock to everyone who asks.
  it("is false when the lock file cannot be written", () => {
    const home = temporaryHome();
    mkdirSync(join(home, ".shepod"));
    writeFileSync(join(home, ".shepod", "agent.lock"), "", { mode: 0o400 });
    expect(lockOn(home).tryLock()).toBe(false);
  });
});
