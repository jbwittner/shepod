import {
  type AccountQuota,
  AgentProvider,
  type AgentProviderValue,
  CorePath,
  HttpStatus,
  QuotaListSchema,
} from "@jbwittner/shepod-common";

import type { Fetcher } from "./session.ts";

/** What the sidebar shows of one window of an account. */
export type QuotaGauge = {
  key: string;
  /** The provider and the length of the window: Claude · 5 h. */
  label: string;
  /** The share used, a whole number; undefined once the window has started again. */
  percent: number | undefined;
  isHigh: boolean;
  /** When the window starts again and how old the reading is; empty when there is nothing to say. */
  note: string;
  /** The agents of the account; undefined when it is the only one of its provider. */
  agents: string | undefined;
};

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;

/** From this share, the gauge is amber. */
const HIGH_PERCENT = 80;

/** Up to this age, a reading is shown as if it were of now. */
const FRESH_MINUTES = 15;

/** The short names of the providers, for a narrow column. */
const PROVIDER_NAMES: Record<AgentProviderValue, string> = {
  [AgentProvider.claudeCode]: "Claude",
  [AgentProvider.codex]: "Codex",
};

const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en", { weekday: "long" });
const DAY_FORMAT = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

/** The quotas of each account, as last read by the agents; undefined when the core does not give them. */
export async function readQuotas(fetcher: Fetcher): Promise<AccountQuota[] | undefined> {
  let quotas: AccountQuota[] | undefined;
  try {
    const response = await fetcher(CorePath.quotas);
    if (response.status === HttpStatus.ok) {
      const list = QuotaListSchema.safeParse(await response.json());
      if (list.success) {
        quotas = list.data.quotas;
      }
    }
  } catch {
    // The core could not be reached, or did not answer JSON: there is nothing to show.
  }
  return quotas;
}

/** The gauges of these accounts at this time, one for each window, in the order of the core. */
export function describeQuotas(quotas: AccountQuota[], now: number): QuotaGauge[] {
  const gauges: QuotaGauge[] = [];
  for (const { provider, agents, windows } of quotas) {
    const accounts = quotas.filter((quota) => quota.provider === provider);
    const names = agents.join(", ");
    let shownNames: string | undefined;
    if (accounts.length > 1) {
      shownNames = names;
    }
    for (const { minutes, usedPercent, resetsAt, readAt } of windows) {
      const notes: string[] = [];
      let percent: number | undefined = Math.round(usedPercent);
      // Without a reset time, a window has started again once its whole length has passed.
      let latestReset = Date.parse(readAt) + minutes * MINUTE_MS;
      if (resetsAt !== undefined) {
        latestReset = Date.parse(resetsAt);
      }
      if (latestReset <= now) {
        percent = undefined;
        notes.push("reset since the last reading");
      } else if (resetsAt !== undefined) {
        notes.push(`resets ${describeReset(latestReset, now)}`);
      }
      // Negative when the clock of the browser is behind the core's.
      const age = Math.floor((now - Date.parse(readAt)) / MINUTE_MS);
      if (age > FRESH_MINUTES) {
        notes.push(`seen ${describeAge(age)} ago`);
      }
      gauges.push({
        key: `${provider} ${names} ${minutes}`,
        label: `${PROVIDER_NAMES[provider]} · ${describeLength(minutes)}`,
        percent,
        isHigh: percent !== undefined && percent >= HIGH_PERCENT,
        note: notes.join(" · "),
        agents: shownNames,
      });
    }
  }
  return gauges;
}

/** The length of a window: 90 min, 5 h, 3 days or week. */
function describeLength(minutes: number): string {
  let length = `${minutes} min`;
  if (minutes === MINUTES_PER_WEEK) {
    length = "week";
  } else if (minutes % MINUTES_PER_DAY === 0) {
    length = countDays(minutes / MINUTES_PER_DAY);
  } else if (minutes % MINUTES_PER_HOUR === 0) {
    length = `${minutes / MINUTES_PER_HOUR} h`;
  }
  return length;
}

/** When a window starts again: the time left, then the day of the week, then the date. */
function describeReset(reset: number, now: number): string {
  const left = Math.ceil((reset - now) / MINUTE_MS);
  const weekday = WEEKDAY_FORMAT.format(reset);
  // At the end of the coming week, the name of today would be read as today.
  const isWeekdayClear = left <= MINUTES_PER_WEEK && weekday !== WEEKDAY_FORMAT.format(now);
  let words: string;
  if (left < MINUTES_PER_HOUR) {
    words = `in ${left} min`;
  } else if (left <= MINUTES_PER_DAY) {
    const minutes = left % MINUTES_PER_HOUR;
    words = `in ${Math.floor(left / MINUTES_PER_HOUR)} h`;
    if (minutes > 0) {
      words += ` ${String(minutes).padStart(2, "0")}`;
    }
  } else if (isWeekdayClear) {
    words = weekday;
  } else {
    words = DAY_FORMAT.format(reset);
  }
  return words;
}

/** The age of a reading, in its largest whole unit. */
function describeAge(minutes: number): string {
  let words: string;
  if (minutes < MINUTES_PER_HOUR) {
    words = `${minutes} min`;
  } else if (minutes < MINUTES_PER_DAY) {
    words = `${Math.floor(minutes / MINUTES_PER_HOUR)} h`;
  } else {
    words = countDays(Math.floor(minutes / MINUTES_PER_DAY));
  }
  return words;
}

/** A number of days, in words. */
function countDays(count: number): string {
  const unit = count === 1 ? "day" : "days";
  return `${count} ${unit}`;
}
