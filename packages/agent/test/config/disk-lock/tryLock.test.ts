import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import { holdDiskLockElsewhere, lockOn, temporaryHome } from "../../helpers.ts";

/** Keeps the lines logged during the test out of its output, and gives them back. */
function loggedLines(): () => string[] {
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => {
    output.mockRestore();
  });
  return () => output.mock.calls.map((call) => String(call[0]));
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

  // The profile replaces such a link: a lock taken through it would then be on another folder.
  it("is still held once a profile is installed, on a disk whose folder was a link", () => {
    const home = temporaryHome();
    const outside = join(home, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(home, ".shepod"));
    expect(lockOn(home).tryLock()).toBe(true);
    updateProfileFolder(home, "Be kind.", []);
    expect(lockOn(home).tryLock()).toBe(false);
  });

  it.each(["a file", "nothing"])(
    "is false when the lock file is a link to %s, which it leaves alone",
    (target) => {
      const lines = loggedLines();
      const home = temporaryHome();
      const outside = join(home, "outside");
      if (target === "a file") {
        writeFileSync(outside, "");
      }
      mkdirSync(join(home, ".shepod"));
      symlinkSync(outside, join(home, ".shepod", "agent.lock"));
      expect(lockOn(home).tryLock()).toBe(false);
      expect(existsSync(outside)).toBe(target === "a file");
      expect(lines().join()).toContain("agent.lock is not a file");
    },
  );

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

  it("says why once, however often it retries a disk that cannot be written", () => {
    const lines = loggedLines();
    const home = temporaryHome();
    chmodSync(home, 0o500);
    const lock = lockOn(home);
    lock.tryLock();
    lock.tryLock();
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('"level":"warn"');
    expect(lines()[0]).toContain("EACCES");
  });

  it("says the new reason when the refusal changes", () => {
    const lines = loggedLines();
    const home = temporaryHome();
    mkdirSync(join(home, ".shepod"));
    const file = join(home, ".shepod", "agent.lock");
    writeFileSync(file, "not a database ".repeat(100), { mode: 0o400 });
    const lock = lockOn(home);
    lock.tryLock();
    chmodSync(file, 0o600);
    lock.tryLock();
    lock.tryLock();
    expect(lines()).toHaveLength(2);
    expect(lines()[1]).toContain("file is not a database");
  });

  it("says the same reason again after it has held the lock", () => {
    const lines = loggedLines();
    const home = temporaryHome();
    const lock = lockOn(home);
    chmodSync(home, 0o500);
    lock.tryLock();
    chmodSync(home, 0o700);
    expect(lock.tryLock()).toBe(true);
    lock.release();
    rmSync(join(home, ".shepod"), { recursive: true });
    chmodSync(home, 0o500);
    lock.tryLock();
    expect(lines()).toHaveLength(2);
  });

  it("says nothing when another holds the lock, here or in another process", async () => {
    const lines = loggedLines();
    const home = temporaryHome();
    const holder = await holdDiskLockElsewhere(home);
    expect(lockOn(home).tryLock()).toBe(false);
    await holder.kill();
    lockOn(home).tryLock();
    expect(lockOn(home).tryLock()).toBe(false);
    expect(lines()).toEqual([]);
  });
});
