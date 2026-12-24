/** Waits for this promise, but not longer than this delay, and tells whether it came in time; leaves no timer. */
export async function waitAtMost(promise: Promise<unknown>, delayMs: number): Promise<boolean> {
  const delay = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => {
    delay.resolve(false);
  }, delayMs);
  const firstToCome = Promise.race([promise.then(() => true), delay.promise]);
  return firstToCome.finally(() => {
    clearTimeout(timer);
  });
}
