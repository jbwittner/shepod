import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { z } from "zod";

import { holdsSecret } from "./check.ts";
import { OUTPUT_FOLDER } from "./checks.ts";
import { redact } from "./redact.ts";
import { AppServerClient } from "./rpc.ts";

/** A `codex app-server` that runs; `stop` ends it and writes the scenario's transcript. */
export type RunningCodex = { client: AppServerClient; stop(): Promise<void> };

/** What a turn did, from the events of that turn only. */
export type TurnResult = {
  status: string;
  turnId: string;
  text: string;
  itemTypes: string[];
  notifications: { method: string; params: unknown }[];
};

/** One notification of app-server. */
type Notification = TurnResult["notifications"][number];

/** Codex's own folder in the container, as in the agent's. */
const DEFAULT_CODEX_HOME = "/home/node/.codex";

/** The folder of the transcripts, one file per scenario. */
export const TRANSCRIPTS_FOLDER = "transcripts";

/** How long app-server may take to end by itself, then to disappear once killed. */
const STOP_TIMEOUT_MS = 5_000;

/**
 * The same for a Codex that uses the owner's login, which it may be renewing: it waits up to 45 s
 * for the new tokens. Stopped before it has written them, it would leave used ones on the disk.
 */
const OWNER_STOP_TIMEOUT_MS = 60_000;

/**
 * How long that Codex keeps its input before: it gives up a renewal 30 s after its input ends. This
 * does not protect a renewal that runs during a turn: interrupting the turn cancels it at once.
 */
const OWNER_HOLD_MS = 20_000;

/** How long a turn may take when the caller does not say. */
const DEFAULT_TURN_TIMEOUT_MS = 300_000;

/** What the client says of itself, with the experimental API that native questions need. */
const INITIALIZE_PARAMS = {
  clientInfo: { name: "shepod-codex-prototype", title: null, version: "0.0.0" },
  capabilities: { experimentalApi: true, requestAttestation: false },
};

/** The requests by which app-server asks for a right; none should come with `never`. */
const APPROVAL_METHODS = [
  "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval",
  "item/permissions/requestApproval",
  "applyPatchApproval",
  "execCommandApproval",
];

/** The answer to `turn/start`. */
const TurnStartResponseSchema = z.object({ turn: z.object({ id: z.string() }) });

/** What places an event in its thread and its turn: `turn/*` events name the turn in `turn`. */
const TurnEventSchema = z.object({
  threadId: z.string(),
  turnId: z.string().optional(),
  turn: z.object({ id: z.string(), status: z.string() }).optional(),
});

/** A piece of an agent message. */
const DeltaSchema = z.object({ delta: z.string() });

/** The start or the end of an item. */
const ItemSchema = z.object({ item: z.object({ id: z.string(), type: z.string() }) });

/** The redacted messages of each scenario: one that restarts Codex keeps a single transcript. */
const transcripts = new Map<string, unknown[]>();

/** Writes a redacted line to the container's errors, for whoever runs the scenario. */
function report(line: string): void {
  process.stderr.write(`${z.string().parse(redact(line))}\n`);
}

/** Tells whether the promise resolves in time; leaves no timer behind. */
async function resolvesWithin(promise: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  const timeout = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => {
    timeout.resolve(false);
  }, timeoutMs);
  const isInTime = await Promise.race([promise.then(() => true), timeout.promise]);
  clearTimeout(timer);
  return isInTime;
}

/** Writes a scenario's transcript; throws, without quoting anything, when a secret may remain. */
function writeTranscript(scenario: string, entries: unknown[]): void {
  const file = join(TRANSCRIPTS_FOLDER, `${scenario}.jsonl`);
  const text = entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  if (holdsSecret(text)) {
    throw new Error(`${file} may hold a secret: not written`);
  }
  mkdirSync(join(OUTPUT_FOLDER, TRANSCRIPTS_FOLDER), { recursive: true });
  writeFileSync(join(OUTPUT_FOLDER, file), text);
}

/**
 * Starts `codex app-server` and initializes it. Only PATH, HOME, CODEX_HOME and the given variables
 * reach it; approval requests are refused. Rejects, once it is stopped, when it does not initialize.
 */
export async function startCodex(options: {
  scenario: string;
  home?: string;
  config?: Record<string, string>;
  environment?: Record<string, string>;
  initializeTimeoutMs?: number;
}): Promise<RunningCodex> {
  const { scenario, home = DEFAULT_CODEX_HOME, config = {}, environment = {} } = options;
  const isOwnerHome = resolve(home) === DEFAULT_CODEX_HOME;
  const stopTimeoutMs = isOwnerHome ? OWNER_STOP_TIMEOUT_MS : STOP_TIMEOUT_MS;
  const entries = transcripts.get(scenario) ?? [];
  transcripts.set(scenario, entries);

  // Codex refuses a CODEX_HOME that does not exist.
  mkdirSync(home, { recursive: true });
  const settings = Object.entries(config).flatMap(([key, value]) => ["-c", `${key}=${value}`]);
  const child = spawn("codex", ["app-server", ...settings], {
    // `codex` is a launcher: its own group lets stop() also kill the program it runs.
    detached: true,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: home, ...environment },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const closing = Promise.withResolvers<undefined>();
  child.once("close", () => {
    closing.resolve(undefined);
  });
  child.once("error", (error) => {
    report(`codex did not start: ${error.message}`);
  });
  createInterface({ input: child.stderr }).on("line", report);

  const client = new AppServerClient({ input: child.stdin, output: child.stdout }, (entry) => {
    entries.push(redact(entry));
  });
  for (const method of APPROVAL_METHODS) {
    client.onServerRequest(method, () => {
      report(`approval refused: ${method}`);
      throw new Error("The prototype approves nothing.");
    });
  }

  /** Ends the process, by force if needed, lets go of its streams, then writes the transcript. */
  async function stop(): Promise<void> {
    if (isOwnerHome) {
      await resolvesWithin(closing.promise, OWNER_HOLD_MS);
    }
    child.stdin.end();
    const hasEnded = await resolvesWithin(closing.promise, stopTimeoutMs);
    const mustBeKilled = !hasEnded && child.pid !== undefined;
    if (mustBeKilled) {
      report("app-server did not end by itself: killed");
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group is already gone: only its streams are left.
      }
      await resolvesWithin(closing.promise, STOP_TIMEOUT_MS);
    }
    for (const stream of child.stdio) {
      stream?.destroy();
    }
    writeTranscript(scenario, entries);
  }

  try {
    await client.request("initialize", INITIALIZE_PARAMS, options.initializeTimeoutMs);
  } catch (error) {
    try {
      await stop();
    } catch (stopError) {
      // The first error says why Codex did not start: this one must not replace it.
      report(stopError instanceof Error ? stopError.message : "the transcript was not written");
    }
    throw error;
  }
  client.notify("initialized");
  return { client, stop };
}

/**
 * Runs one turn and gathers its own events, even those that come before the answer to `turn/start`.
 * Rejects when the turn is refused, does not end in time, or app-server stops.
 */
export async function collectTurn(
  client: AppServerClient,
  params: { threadId: string; text: string; settings?: Record<string, unknown> },
  options: { timeoutMs?: number; onItemStarted?: (type: string, turnId: string) => void } = {},
): Promise<TurnResult> {
  const { timeoutMs = DEFAULT_TURN_TIMEOUT_MS, onItemStarted } = options;
  const result: TurnResult = {
    status: "",
    turnId: "",
    text: "",
    itemTypes: [],
    notifications: [],
  };
  const early: Notification[] = [];
  const itemIds = new Set<string>();
  const ending = Promise.withResolvers<undefined>();
  const failure = Promise.withResolvers<never>();

  /** Adds an event to the result, unless it is another thread's or another turn's. */
  function gather(notification: Notification): void {
    const { method, params: eventParams } = notification;
    const event = TurnEventSchema.safeParse(eventParams).data;
    const eventTurnId = event?.turnId ?? event?.turn?.id;
    const isOfThisTurn = event?.threadId === params.threadId && eventTurnId === result.turnId;
    if (isOfThisTurn) {
      result.notifications.push(notification);
      const item = ItemSchema.safeParse(eventParams).data?.item;
      const isNewItem = item !== undefined && !itemIds.has(item.id);
      if (isNewItem) {
        itemIds.add(item.id);
        result.itemTypes.push(item.type);
      }
      if (method === "item/agentMessage/delta") {
        result.text += DeltaSchema.parse(eventParams).delta;
      } else if (method === "item/started" && item !== undefined) {
        onItemStarted?.(item.type, result.turnId);
      } else if (method === "turn/completed") {
        result.status = event.turn?.status ?? "";
        ending.resolve(undefined);
      }
    }
  }

  /** Starts the turn, takes the events that came before its id was known, then waits for its end. */
  async function run(): Promise<void> {
    const answer = await client.request("turn/start", {
      ...params.settings,
      threadId: params.threadId,
      input: [{ type: "text", text: params.text, text_elements: [] }],
    });
    result.turnId = TurnStartResponseSchema.parse(answer).turn.id;
    for (const notification of early) {
      gather(notification);
    }
    await ending.promise;
  }

  const removeListener = client.onNotification((method, eventParams) => {
    const isTurnKnown = result.turnId !== "";
    if (isTurnKnown) {
      try {
        gather({ method, params: eventParams });
      } catch (error) {
        // Thrown from here, it would end this process.
        failure.reject(error);
      }
    } else {
      early.push({ method, params: eventParams });
    }
  });
  const removeStopListener = client.onStopped(() => {
    failure.reject(new Error("app-server stopped during the turn"));
  });
  const timer = setTimeout(() => {
    failure.reject(new Error(`the turn did not end in ${timeoutMs} ms`));
  }, timeoutMs);
  try {
    await Promise.race([run(), failure.promise]);
  } finally {
    clearTimeout(timer);
    removeListener();
    removeStopListener();
  }
  return result;
}
