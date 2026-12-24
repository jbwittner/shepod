import { describe, expect, it, onTestFinished } from "vitest";

import { DiskLock } from "../../../src/config/disk-lock.ts";
import { temporaryHome } from "../../helpers.ts";

/** A lock on this home, freed at the end of the test. */
function lockOn(home: string): DiskLock {
  const lock = new DiskLock(home);
  onTestFinished(() => {
    lock.release();
  });
  return lock;
}

describe("DiskLock.release", () => {
  it("frees the disk for another", () => {
    const home = temporaryHome();
    const first = lockOn(home);
    first.tryLock();
    first.release();
    expect(lockOn(home).tryLock()).toBe(true);
  });

  it("does nothing when no lock is held, even twice", () => {
    const lock = lockOn(temporaryHome());
    lock.release();
    expect(lock.tryLock()).toBe(true);
    lock.release();
    lock.release();
    expect(lock.tryLock()).toBe(true);
  });

  it("leaves the holder its lock when another, refused, releases", () => {
    const home = temporaryHome();
    lockOn(home).tryLock();
    const refused = lockOn(home);
    refused.tryLock();
    refused.release();
    expect(lockOn(home).tryLock()).toBe(false);
  });
});
