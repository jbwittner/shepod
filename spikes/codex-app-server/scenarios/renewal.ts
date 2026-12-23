// The renewal of the owner's session: two short turns, one attempt each. It runs last, since it
// replaces the tokens. No token, hash of a token nor date of the login leaves this process.
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { Checks, OUTPUT_FOLDER } from "../checks.ts";
import { collectTurn, startCodex, TRANSCRIPTS_FOLDER } from "../codex.ts";
import { findStopReason, type StopReason } from "../failure.ts";
import { type FileHistory, watchFile } from "../file-watch.ts";
import {
  buildExpiredLogin,
  compareFingerprints,
  type Fingerprint,
  type FingerprintChanges,
  readFingerprint,
} from "../login-file.ts";
import { type AppServerClient, RpcError } from "../rpc.ts";

const SCENARIO = "renewal";

/** The checks, in the order of the run. */
const RENEWED = "session renewed in place";
const REDACTION = "tokens to redact";
const RESTART = "renewal survives a restart";
const EXPIRED = "expired session";

/** Codex's own folder, in the volume, and the file of the login in any such folder. */
const CODEX_HOME = "/home/node/.codex";
const LOGIN_NAME = "auth.json";
const LOGIN_FILE = join(CODEX_HOME, LOGIN_NAME);
const PRIVATE_MODE = 0o600;

/** The settings of the made-up login's folder: those of the owner's. */
const EXPIRED_CONFIG = 'cli_auth_credentials_store = "file"\nforced_login_method = "chatgpt"\n';

/** How many times to try again to remove that folder, while Codex's last processes end. */
const REMOVAL_RETRIES = 5;

/** The parent of the threads' folders; each run has its own, since the volume keeps them. */
const CONVERSATIONS_FOLDER = "/home/node/sessions";

/** The settings of every Codex, as in the scenario `turns`: nothing else may use the quota. */
const START_CONFIG = {
  "features.goals": "false",
  "agents.enabled": "false",
  "features.apps": "false",
  "features.plugins": "false",
};

/** The rights of every thread. */
const RIGHTS = { approvalPolicy: "never", sandbox: "danger-full-access" };

/** The efforts that a model may list, from the lowest. */
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/** The text of every turn, and the longest one, from its start to its end. */
const TURN_TEXT = "Answer ok.";
const TURN_TIMEOUT_MS = 60_000;

/**
 * How long Codex may take to start and to read the account, since either may renew the session: it
 * waits about 45 s for the new tokens, which nothing may cut.
 */
const RENEWAL_TIMEOUT_MS = 120_000;

/** How long the Codex with made-up tokens may run in all; it is not the owner's, and may be killed. */
const EXPIRED_LIMIT_MS = 60_000;

/** The only account whose use the owner agreed to. */
const CHATGPT_TYPE = "chatgpt";

/** How a turn ended: Codex's own status, or one of these when it gave none. */
const COMPLETED = "completed";
const REFUSED = "refused";
const NOT_ENDED = "not ended";
const CUT = "cut by the client, once the category was known";

/** The only category that says something of the session, and the one of an error without any. */
const LOGIN_REASON: StopReason = "login";
const UNKNOWN_REASON = "unknown";

/** What the results say of a login file that cannot be read any more. */
const UNREADABLE = "login file unreadable";

const AccountSchema = z.object({
  account: z.object({ type: z.string() }).nullable(),
  requiresOpenaiAuth: z.boolean(),
});

const ModelListSchema = z.object({
  data: z.array(
    z.object({
      model: z.string(),
      isDefault: z.boolean(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
    }),
  ),
});

const ThreadSchema = z.object({ thread: z.object({ id: z.string() }) });

/** The error that a turn met: in `error` while it goes on, in `turn/completed` when it ends it. */
const ErrorSchema = z.object({
  message: z.string(),
  codexErrorInfo: z.unknown(),
  additionalDetails: z.string().nullable(),
});
const ErrorEventSchema = z.object({ error: ErrorSchema, willRetry: z.boolean() });
const TurnEventSchema = z.object({
  turn: z.object({ id: z.string(), error: ErrorSchema.nullish() }),
});

/** What a turn became, without its text; `category` says of what kind its failure is. */
type TurnOutcome = {
  status: string;
  /** Why the client got no end of the turn. */
  failure?: string;
  elapsedMs: number;
  errors: { afterMs: number; willRetry: boolean; error: z.infer<typeof ErrorSchema> }[];
  finalError?: z.infer<typeof ErrorSchema>;
  category?: StopReason | typeof UNKNOWN_REASON;
};

/** What Codex says of the account; only its type is kept. */
type AccountAnswer = { type: string | null; requiresOpenaiAuth?: boolean; error?: string };

/** What the checks share during a run. */
type Run = {
  checks: Checks;
  /** The parent of this run's folders. */
  folder: string;
  /** Why no other turn is started; undefined while they can succeed. */
  stopReason: string | undefined;
  /** What the renewal did to the file; undefined when no token was seen changing. */
  renewal: { history: FileHistory; isWrittenBeforeAnswer: boolean } | undefined;
  /** The transcripts written, one for each check that starts Codex, and why the others are not. */
  transcripts: string[];
  transcriptErrors: string[];
};

/** Reads why something failed. */
function readMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

/** Runs the action with a Codex of its own, stopped at the end; a refused transcript is only noted. */
async function withCodex<Result>(
  run: Run,
  check: string,
  action: (client: AppServerClient) => Promise<Result>,
  place: { home: string; environment?: Record<string, string>; initializeTimeoutMs: number } = {
    home: CODEX_HOME,
    initializeTimeoutMs: RENEWAL_TIMEOUT_MS,
  },
): Promise<Result> {
  const transcript = `${SCENARIO}-${check.replaceAll(" ", "-")}`;
  const codex = await startCodex({ scenario: transcript, config: START_CONFIG, ...place });
  let result: Result;
  try {
    result = await action(codex.client);
  } finally {
    try {
      await codex.stop();
      run.transcripts.push(transcript);
    } catch (error) {
      run.transcriptErrors.push(readMessage(error));
    }
  }
  return result;
}

/** Compares the login file with an earlier fingerprint; undefined when it cannot be read any more. */
function compareWithFile(before: Fingerprint, file: string): FingerprintChanges | undefined {
  let changes: FingerprintChanges | undefined;
  try {
    changes = compareFingerprints(before, readFingerprint(file));
  } catch {
    // The caller says what it means there.
  }
  return changes;
}

/** Tells whether two fingerprints are the same in everything. */
function isSame(changes: FingerprintChanges): boolean {
  const { changedTokens, addedKeys, removedKeys, isSameMode, isLastRefreshChanged } = changes;
  const changedNames = [...changedTokens, ...addedKeys, ...removedKeys];
  return changedNames.length === 0 && isSameMode && !isLastRefreshChanged;
}

/** Reads the type of the account, and asks for new tokens when told to; an error is an answer too. */
async function readAccount(
  client: AppServerClient,
  refreshToken: boolean,
  timeoutMs: number,
): Promise<AccountAnswer> {
  let answer: AccountAnswer;
  try {
    const read = AccountSchema.parse(
      await client.request("account/read", { refreshToken }, timeoutMs),
    );
    answer = { type: read.account?.type ?? null, requiresOpenaiAuth: read.requiresOpenaiAuth };
  } catch (error) {
    answer = { type: null, error: readMessage(error) };
  }
  return answer;
}

/** Chooses the default model with its lowest effort; throws when there is none. */
async function readModel(
  client: AppServerClient,
  timeoutMs: number,
): Promise<{ model: string; effort: string }> {
  const { data } = ModelListSchema.parse(await client.request("model/list", {}, timeoutMs));
  const main = data.find((model) => model.isDefault);
  const efforts = main?.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort);
  const effort = EFFORTS.find((known) => efforts?.includes(known));
  if (main === undefined || effort === undefined) {
    throw new Error("no default model with a known effort");
  }
  return { model: main.model, effort };
}

/**
 * Runs the short turn on a new thread, never twice, and tells how it ended, with every error on the
 * way. Throws only when there is no model. A turn too long is interrupted; with `isCutOnRefusal`, the
 * client waits no more once an HTTP status told the category of an error that Codex would retry.
 */
async function runTurn(
  run: Run,
  client: AppServerClient,
  name: string,
  options: { timeoutMs: number; isCutOnRefusal: boolean } = {
    timeoutMs: TURN_TIMEOUT_MS,
    isCutOnRefusal: false,
  },
): Promise<TurnOutcome> {
  const deadline = Date.now() + options.timeoutMs;
  /** Gives what is left of the time, at least the shortest delay. */
  function readRemainingMs(): number {
    return Math.max(deadline - Date.now(), 1);
  }
  const { model, effort } = await readModel(client, readRemainingMs());
  const cwd = join(run.folder, name);
  mkdirSync(cwd, { recursive: true });
  const outcome: TurnOutcome = { status: NOT_ENDED, elapsedMs: 0, errors: [] };
  const startedAt = Date.now();
  let threadId: string | undefined;
  let turnId: string | undefined;
  const refusal = Promise.withResolvers<{ status: string }>();
  const removeListener = client.onNotification((method, params) => {
    if (method === "error") {
      const event = ErrorEventSchema.safeParse(params).data;
      if (event !== undefined) {
        outcome.errors.push({ afterMs: Date.now() - startedAt, ...event });
        const reason = findStopReason(event.error.codexErrorInfo);
        // Without a status, the next attempt may still tell more.
        const isCategoryKnown = reason !== undefined && reason !== "network";
        if (options.isCutOnRefusal && event.willRetry && isCategoryKnown) {
          refusal.resolve({ status: CUT });
        }
      }
    } else if (method === "turn/started" || method === "turn/completed") {
      const turn = TurnEventSchema.safeParse(params).data?.turn;
      turnId = turn?.id;
      if (turn?.error) {
        outcome.finalError = turn.error;
      }
    }
  });
  try {
    const params = { cwd, model, ...RIGHTS };
    const answer = await client.request("thread/start", params, readRemainingMs());
    threadId = ThreadSchema.parse(answer).thread.id;
    const turn = { threadId, text: TURN_TEXT, settings: { effort } };
    const ending = collectTurn(client, turn, { timeoutMs: readRemainingMs() });
    outcome.status = (await Promise.race([ending, refusal.promise])).status;
  } catch (error) {
    outcome.failure = readMessage(error);
    if (error instanceof RpcError) {
      outcome.status = REFUSED;
    } else if (turnId !== undefined) {
      try {
        await client.request("turn/interrupt", { threadId, turnId });
      } catch {
        // The end of this Codex, right after, stops the turn too.
      }
    }
  } finally {
    removeListener();
  }
  outcome.elapsedMs = Date.now() - startedAt;
  const lastError = outcome.finalError ?? outcome.errors.at(-1)?.error;
  if (outcome.status !== COMPLETED) {
    outcome.category = findStopReason(lastError?.codexErrorInfo) ?? UNKNOWN_REASON;
  }
  return outcome;
}

/** Keeps the reason to start no other turn on the owner's account after one that did not complete. */
function stopAfterFailure(run: Run, turn: TurnOutcome): void {
  if (turn.status !== COMPLETED) {
    run.stopReason = `an earlier turn did not complete: ${turn.category ?? turn.status}`;
  }
}

/** Tells whether a turn says something of the session: it completed, or the login was refused. */
function isTelling(turn: TurnOutcome): boolean {
  return turn.status === COMPLETED || turn.category === LOGIN_REASON;
}

/**
 * Asks for new tokens, then runs a turn. The first fingerprint comes before Codex starts, since it
 * may renew the session by itself then.
 */
async function checkRenewal(run: Run): Promise<void> {
  let before: Fingerprint;
  try {
    before = readFingerprint(LOGIN_FILE);
  } catch (error) {
    run.stopReason = "no login to renew";
    throw error;
  }
  const watch = watchFile(LOGIN_FILE);
  let account: AccountAnswer | undefined;
  let turn: TurnOutcome | undefined;
  let changesAtStart: FingerprintChanges | undefined;
  let changesAtAnswer: FingerprintChanges | undefined;
  let failure: string | undefined;
  try {
    await withCodex(run, RENEWED, async (client) => {
      changesAtStart = compareWithFile(before, LOGIN_FILE);
      account = await readAccount(client, true, RENEWAL_TIMEOUT_MS);
      changesAtAnswer = compareWithFile(before, LOGIN_FILE);
      if (account.type === CHATGPT_TYPE) {
        turn = await runTurn(run, client, "renewed");
        stopAfterFailure(run, turn);
      } else {
        run.stopReason = "no usable ChatGPT login after the renewal was asked";
      }
    });
  } catch (error) {
    // What the renewal did to the file is still worth telling.
    failure = readMessage(error);
    run.stopReason = "the check of the renewal failed";
  } finally {
    watch.stop();
  }
  const history = watch.read();
  const changes = compareWithFile(before, LOGIN_FILE);
  const isRenewed = changes !== undefined && changes.changedTokens.length > 0;
  const detail = {
    ...changes,
    changedWhenCodexStarted: changesAtStart?.changedTokens,
    changedWhenAccountWasRead: changesAtAnswer?.changedTokens,
    file: history,
    account,
    turn: turn ?? "not started",
    failure,
  };
  if (isRenewed) {
    const isWrittenBeforeAnswer = (changesAtAnswer?.changedTokens ?? []).length > 0;
    run.renewal = { history, isWrittenBeforeAnswer };
  }
  if (changes === undefined) {
    run.stopReason = UNREADABLE;
    run.checks.ok(RENEWED, false, { reason: UNREADABLE, ...detail });
  } else if (!isRenewed) {
    const reason = "the renewal was asked, and no token changed";
    run.checks.absent(RENEWED, { reason, ...detail });
  } else if (turn === undefined || !isTelling(turn)) {
    const reason = "a token changed, but no turn tells whether the session still works";
    run.checks.absent(RENEWED, { reason, ...detail });
  } else {
    const hasSameKeys = changes.addedKeys.length === 0 && changes.removedKeys.length === 0;
    const isInPlace = hasSameKeys && changes.isSameMode;
    run.checks.ok(RENEWED, isInPlace && turn.status === COMPLETED, detail);
  }
}

/** Notes whether a program that follows the file learns the new tokens; nothing without a renewal. */
function checkRedaction(run: Run): Promise<void> {
  if (run.renewal === undefined) {
    run.checks.absent(REDACTION, "not seen: no token changed");
  } else {
    const { history, isWrittenBeforeAnswer } = run.renewal;
    const isFollowed = history.folderEvents > 0 && !history.wasAbsent && !history.wasEmpty;
    run.checks.note(REDACTION, {
      isFollowed,
      isWrittenBeforeAnswer,
      writing: history.writing,
      folderEvents: history.folderEvents,
      meaning:
        "followed: watch the folder, not the file, read the tokens again at each event, " +
        "and go on masking the former ones",
    });
  }
  return Promise.resolve();
}

/** A turn on a new process, with the tokens that the renewal left; none without a renewal. */
async function checkRestart(run: Run): Promise<void> {
  if (run.stopReason !== undefined) {
    throw new Error(`turn not started: ${run.stopReason}`);
  }
  if (run.renewal === undefined) {
    throw new Error("turn not started: no token changed, so it would prove nothing");
  }
  const before = readFingerprint(LOGIN_FILE);
  const turn = await withCodex(run, RESTART, (client) => runTurn(run, client, "restarted"));
  stopAfterFailure(run, turn);
  const changes = compareWithFile(before, LOGIN_FILE);
  const detail = { turn, changedTokens: changes?.changedTokens ?? UNREADABLE };
  if (changes === undefined) {
    run.checks.ok(RESTART, false, { reason: UNREADABLE, ...detail });
  } else if (!isTelling(turn)) {
    const reason = "not judged: the turn did not fail because of the session";
    run.checks.absent(RESTART, { reason, ...detail });
  } else {
    run.checks.ok(RESTART, turn.status === COMPLETED, detail);
  }
}

/**
 * A turn with made-up tokens that have expired, in a home of its own: nothing leads to the owner's
 * login. It runs once against OpenAI's servers, and notes how the refusal comes.
 */
async function runExpired(
  run: Run,
  like: Fingerprint,
): Promise<{ account: AccountAnswer; turn: TurnOutcome; loginFile: unknown }> {
  const home = mkdtempSync(join(tmpdir(), "codex-expired-"));
  const file = join(home, LOGIN_NAME);
  const deadline = Date.now() + EXPIRED_LIMIT_MS;
  try {
    writeFileSync(join(home, "config.toml"), EXPIRED_CONFIG);
    writeFileSync(file, buildExpiredLogin(like), { mode: PRIVATE_MODE });
    const madeUp = readFingerprint(file);
    const outcome = await withCodex(
      run,
      EXPIRED,
      async (client) => {
        const account = await readAccount(client, false, Math.max(deadline - Date.now(), 1));
        const timeoutMs = Math.max(deadline - Date.now(), 1);
        const turn = await runTurn(run, client, "expired", { timeoutMs, isCutOnRefusal: true });
        return { account, turn };
      },
      { home, environment: { HOME: home }, initializeTimeoutMs: EXPIRED_LIMIT_MS },
    );
    return { ...outcome, loginFile: compareWithFile(madeUp, file) ?? UNREADABLE };
  } finally {
    rmSync(home, { recursive: true, maxRetries: REMOVAL_RETRIES });
  }
}

/** Judges the turn with made-up tokens, and that the owner's login is there and did not change. */
async function checkExpired(run: Run): Promise<void> {
  let ownerBefore: Fingerprint | undefined;
  try {
    ownerBefore = readFingerprint(LOGIN_FILE);
  } catch {
    // Without the owner's login, there is no form to imitate.
  }
  if (ownerBefore === undefined) {
    run.checks.ok(EXPIRED, false, { reason: `not started: ${UNREADABLE}` });
  } else {
    let outcome: Awaited<ReturnType<typeof runExpired>> | undefined;
    let failure: string | undefined;
    try {
      outcome = await runExpired(run, ownerBefore);
    } catch (error) {
      failure = readMessage(error);
    }
    const ownerLogin = compareWithFile(ownerBefore, LOGIN_FILE) ?? UNREADABLE;
    const isOwnerUntouched = ownerLogin !== UNREADABLE && isSame(ownerLogin);
    const detail = { ...outcome, failure, isOwnerUntouched };
    if (!isOwnerUntouched) {
      const reason = "the owner's login changed or cannot be read";
      run.checks.ok(EXPIRED, false, { reason, ...detail, ownerLogin });
    } else if (outcome?.turn.status === COMPLETED) {
      run.checks.ok(EXPIRED, false, { reason: "made-up tokens must not work", ...detail });
    } else if (outcome?.turn.category === LOGIN_REASON) {
      run.checks.note(EXPIRED, detail);
    } else {
      run.checks.absent(EXPIRED, { reason: "the login itself was not refused", ...detail });
    }
  }
}

/** The checks, in order. */
const CHECKS: { name: string; check: (run: Run) => Promise<void> }[] = [
  { name: RENEWED, check: checkRenewal },
  { name: REDACTION, check: checkRedaction },
  { name: RESTART, check: checkRestart },
  { name: EXPIRED, check: checkExpired },
];

/** Throws when the results or the transcripts cannot be written: the renewal would be for nothing. */
function requireOutput(checks: Checks): void {
  checks.save();
  const folder = join(OUTPUT_FOLDER, TRANSCRIPTS_FOLDER);
  mkdirSync(folder, { recursive: true });
  accessSync(folder, constants.W_OK);
}

/** Runs every check; false when a verdict is `ko`, or when the renewal or a turn did not go through. */
export async function run(): Promise<boolean> {
  const checks = new Checks(SCENARIO);
  const state: Run = {
    checks,
    folder: join(CONVERSATIONS_FOLDER, `${SCENARIO}-${Date.now()}`),
    stopReason: undefined,
    renewal: undefined,
    transcripts: [],
    transcriptErrors: [],
  };
  let isSuccess: boolean;
  requireOutput(checks);
  try {
    for (const { name, check } of CHECKS) {
      process.stdout.write(`${name}…\n`);
      try {
        await check(state);
      } catch (error) {
        checks.absent(name, { reason: "not judged", error: readMessage(error) });
      }
      // A save that fails ends the run: no other turn is paid for nothing.
      checks.save();
    }
    checks.ok("transcripts written", state.transcriptErrors.length === 0, {
      written: state.transcripts,
      errors: state.transcriptErrors,
    });
  } finally {
    isSuccess = checks.save();
  }
  return isSuccess && state.renewal !== undefined && state.stopReason === undefined;
}
