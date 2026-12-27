import { type QuotaWindow, QuotaWindowSchema } from "@jbwittner/shepod-common";

const MILLISECONDS_PER_SECOND = 1000;
const DAY_MS = 86_400_000;

/** How far a reset time may be, before and after now: any other is a mistake, such as another unit. */
const OLDEST_RESET_MS = DAY_MS;
const LATEST_RESET_MS = 366 * DAY_MS;

/** The bounds of a share, in percent. */
const NO_USE_PERCENT = 0;
const FULL_USE_PERCENT = 100;

/** Keeps one decimal of a share: more are the errors of a multiplication. */
const SHARE_PRECISION = 10;

/**
 * A window as the core takes it, with its share cut to what a gauge shows. A reset time that makes no
 * sense is left out; undefined when the length or the share cannot be used.
 */
export function quotaWindow(
  minutes: number,
  usedPercent: number,
  resetsAtSeconds: number | undefined,
): QuotaWindow | undefined {
  const rounded = Math.round(usedPercent * SHARE_PRECISION) / SHARE_PRECISION;
  const window: QuotaWindow = {
    minutes,
    usedPercent: Math.min(Math.max(rounded, NO_USE_PERCENT), FULL_USE_PERCENT),
  };
  if (resetsAtSeconds !== undefined) {
    const resetsAtMs = resetsAtSeconds * MILLISECONDS_PER_SECOND;
    const delayMs = resetsAtMs - Date.now();
    const isPlausible = delayMs >= -OLDEST_RESET_MS && delayMs <= LATEST_RESET_MS;
    if (isPlausible) {
      window.resetsAt = new Date(resetsAtMs).toISOString();
    }
  }
  return QuotaWindowSchema.safeParse(window).data;
}
