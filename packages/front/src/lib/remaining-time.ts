/** A question's time limit is in seconds, the dates of the page in milliseconds. */
export const MILLISECONDS_PER_SECOND = 1000;

/** The units of a duration. */
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

/** Digits of the minutes after an hour, and of the seconds. */
const UNIT_DIGITS = 2;

/** The time left until endsAt, as "4:59" or "1:00:00"; "0:00" once it is past. */
export function remainingTime(endsAt: number, now: number): string {
  // Rounded up: "0:00" shows only once the time is over.
  const total = Math.max(0, Math.ceil((endsAt - now) / MILLISECONDS_PER_SECOND));
  const seconds = String(total % SECONDS_PER_MINUTE).padStart(UNIT_DIGITS, "0");
  const totalMinutes = Math.floor(total / SECONDS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  let time = `${String(totalMinutes)}:${seconds}`;
  if (hours > 0) {
    const minutes = String(totalMinutes % MINUTES_PER_HOUR).padStart(UNIT_DIGITS, "0");
    time = `${String(hours)}:${minutes}:${seconds}`;
  }
  return time;
}
