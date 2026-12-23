import { setTimeout as delay } from "node:timers/promises";

/**
 * Reads again until there is a value, and gives it; a read that fails counts as no value yet. Gives
 * undefined when none came in time. It reads once at least, and never cuts a read short.
 */
export async function waitFor<Value>(
  read: () => Value | undefined | Promise<Value | undefined>,
  bounds: { timeoutMs: number; delayMs: number },
): Promise<Value | undefined> {
  const deadline = Date.now() + bounds.timeoutMs;
  let value: Value | undefined;
  let isOver = false;
  while (!isOver) {
    try {
      value = await read();
    } catch {
      // What is read may not be ready: the next read tells.
    }
    isOver = value !== undefined || Date.now() + bounds.delayMs > deadline;
    if (!isOver) {
      await delay(bounds.delayMs);
    }
  }
  return value;
}
