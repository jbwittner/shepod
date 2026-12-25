import { chmodSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { lockOn, spyOnLogs, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DiskLock.hasFailed", () => {
  it("is false before the first try, and while the lock is held", () => {
    const lock = lockOn(temporaryHome());
    expect(lock.hasFailed).toBe(false);
    lock.tryLock();
    expect(lock.hasFailed).toBe(false);
  });

  it("is false when another holds the lock", () => {
    const home = temporaryHome();
    lockOn(home).tryLock();
    const refused = lockOn(home);
    refused.tryLock();
    expect(refused.hasFailed).toBe(false);
  });

  it("is true while the disk refuses the folder, until it is locked", () => {
    spyOnLogs();
    const home = temporaryHome();
    const lock = lockOn(home);
    chmodSync(home, 0o500);
    lock.tryLock();
    expect(lock.hasFailed).toBe(true);
    chmodSync(home, 0o700);
    lock.tryLock();
    expect(lock.hasFailed).toBe(false);
  });

  it("is false again once the disk works but another took it meanwhile", () => {
    spyOnLogs();
    const home = temporaryHome();
    const lock = lockOn(home);
    chmodSync(home, 0o500);
    lock.tryLock();
    chmodSync(home, 0o700);
    lockOn(home).tryLock();
    lock.tryLock();
    expect(lock.hasFailed).toBe(false);
  });
});
