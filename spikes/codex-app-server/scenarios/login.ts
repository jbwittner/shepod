// The login of the owner's ChatGPT account, and what Codex makes of an API key. It logs in nobody:
// it waits for the login that the owner makes in another terminal (see README.md).
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { Checks } from "../checks.ts";
import { type RunningCodex, startCodex } from "../codex.ts";
import { redact } from "../redact.ts";
import { waitFor } from "../wait.ts";

const SCENARIO = "login";

/** Codex's own folder, in the volume: `codex login` writes there too. */
const CODEX_HOME = "/home/node/.codex";

/** The file of the login. Only its existence, its mode and its path are read, never its content. */
const LOGIN_FILE = join(CODEX_HOME, "auth.json");

/** The mode of a file that only its owner reads and writes, and the bits that tell it. */
const PRIVATE_MODE = "0600";
const MODE_BITS = 0o777;

/** What the owner runs in another terminal; the name is the one that README.md gives the container. */
const LOGIN_COMMAND = "docker exec -it shepod-codex-login codex login --device-auth";

/** The settings of every CODEX_HOME: the login is a file, and no goal makes Codex loop alone. */
const FILE_SETTING = 'cli_auth_credentials_store = "file"';
const FORCED_SETTING = 'forced_login_method = "chatgpt"';
const GOALS_SETTING = "[features]\ngoals = false";
const START_CONFIG = { "features.goals": "false" };

/** A made-up API key, built at run time so that no scanner takes this file for a leak. */
const MADE_UP_KEY = ["s", "k-proj-", "MADEUPAAAA", "BBBBCCCCDDDDEEEEFFFF"].join("");

/** A proxy that nothing serves, so that the made-up key never leaves the container. */
const CLOSED_PROXY = "http://127.0.0.1:9";
const NO_NETWORK = { HTTPS_PROXY: CLOSED_PROXY, HTTP_PROXY: CLOSED_PROXY, ALL_PROXY: CLOSED_PROXY };

/** How long `codex login --with-api-key` may take. */
const COMMAND_TIMEOUT_MS = 30_000;

/**
 * How long the owner has to log in: twice what their code lasts, since the end of the container
 * kills their command. A shorter wait is for trials.
 */
const LOGIN_TIMEOUT_VARIABLE = "LOGIN_TIMEOUT_MS";
const DEFAULT_LOGIN_TIMEOUT_MS = 1_800_000;

/**
 * How long Codex may take, at least, to recognize the file: it may not be completely written, or
 * be an older one that no longer works, which the owner's login then replaces.
 */
const MIN_RECOGNITION_TIMEOUT_MS = 60_000;

/** How long the app-server that already runs may take to answer, when it fails first. */
const RUNNING_TIMEOUT_MS = 30_000;

/** Between two looks at the login. */
const POLL_DELAY_MS = 2_000;

/** The type of the owner's account. */
const CHATGPT_TYPE = "chatgpt";

/** The checks that need the login. */
const SEEN_BY_RUNNING = "login seen by a running app-server";
const RECOGNIZED = "ChatGPT login recognized";
const PROTECTED = "file protected";

/** The answer to `account/read`; only the type of the account is read. */
const AccountSchema = z.object({ account: z.object({ type: z.string() }).nullable() });

/** What an API key became: the exit code of the login, and the account that Codex then reports. */
type KeyOutcome = { exitCode: number | null; accountType: string | null };

/** Reads why something failed. */
function readMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

/** Writes the settings of a CODEX_HOME, one after the other. */
function writeConfig(home: string, settings: string[]): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.toml"), `${settings.join("\n")}\n`);
}

/** Reads the type of the account that this Codex uses, without renewing its session; null for none. */
async function readAccountType(codex: RunningCodex): Promise<string | null> {
  const answer = await codex.client.request("account/read", { refreshToken: false });
  return AccountSchema.parse(answer).account?.type ?? null;
}

/** Reads the type of the account with a Codex started for that; null for none. */
async function readTypeOnNewProcess(
  home: string,
  environment: Record<string, string> = {},
): Promise<string | null> {
  const codex = await startCodex({ scenario: SCENARIO, home, config: START_CONFIG, environment });
  let type: string | null;
  try {
    type = await readAccountType(codex);
  } finally {
    try {
      await codex.stop();
    } catch {
      // The transcript was refused: the last Codex to stop writes it whole, and tells.
      process.stderr.write("The transcript is not written yet: it may hold a secret.\n");
    }
  }
  return type;
}

/** Gives the made-up key to `codex login` in a home of its own, deleted at the end. */
async function tryKey(settings: string[]): Promise<KeyOutcome> {
  const home = mkdtempSync(join(tmpdir(), "codex-key-"));
  let outcome: KeyOutcome;
  try {
    writeConfig(home, settings);
    const { status } = spawnSync("codex", ["login", "--with-api-key"], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: home, ...NO_NETWORK },
      input: MADE_UP_KEY,
      timeout: COMMAND_TIMEOUT_MS,
    });
    outcome = { exitCode: status, accountType: await readTypeOnNewProcess(home, NO_NETWORK) };
  } finally {
    rmSync(home, { recursive: true });
  }
  return outcome;
}

/**
 * No account must come of the key with the setting, and one without it, or its absence proves
 * nothing. Without an exit code, `codex login` did not end by itself, and nothing is judged.
 */
async function checkKeys(checks: Checks): Promise<void> {
  const forced = await tryKey([FILE_SETTING, FORCED_SETTING, GOALS_SETTING]);
  const free = await tryKey([FILE_SETTING, GOALS_SETTING]);
  const isRecognized = free.accountType !== null && free.accountType !== CHATGPT_TYPE;
  const detail = { setting: FORCED_SETTING, withSetting: forced, withoutSetting: free };
  const hasBothEnded = forced.exitCode !== null && free.exitCode !== null;
  if (!hasBothEnded) {
    const reason = "not judged: codex login did not end by itself";
    checks.absent("API key refused", { reason, ...detail });
  } else if (!isRecognized) {
    const reason = "not judged: the key is not accepted without the setting either";
    checks.absent("API key refused", { reason, ...detail });
  } else {
    checks.ok("API key refused", forced.accountType === null, detail);
  }
  if (free.exitCode === null) {
    const reason = "not judged: codex login did not end by itself";
    checks.absent("API key recognized", { reason, ...free });
  } else {
    checks.ok("API key recognized", isRecognized, free);
  }
}

/** Judges the file of the login by its path and its mode. */
function checkFile(checks: Checks): void {
  const status = lstatSync(LOGIN_FILE);
  const mode = `0${(status.mode & MODE_BITS).toString(8)}`;
  const isProtected = status.isFile() && mode === PRIVATE_MODE;
  checks.ok(PROTECTED, isProtected, { path: LOGIN_FILE, mode });
}

/** Judges whether the process that ran before the login uses this account now; an error is retried. */
async function checkRunning(checks: Checks, running: RunningCodex, type: string): Promise<void> {
  let lastError = "none";
  /** Reads the answer, even without an account, and keeps the error for the detail of the check. */
  async function readAnswer(): Promise<{ accountType: string | null }> {
    try {
      return { accountType: await readAccountType(running) };
    } catch (error) {
      lastError = readMessage(error);
      throw error;
    }
  }
  const answer = await waitFor(readAnswer, {
    timeoutMs: RUNNING_TIMEOUT_MS,
    delayMs: POLL_DELAY_MS,
  });
  if (answer === undefined) {
    const reason = "not judged: account/read only failed on the running app-server";
    checks.absent(SEEN_BY_RUNNING, { reason, lastError });
  } else {
    checks.ok(SEEN_BY_RUNNING, answer.accountType === type, {
      ...answer,
      meaning: "ko: the driver must start app-server after the login",
    });
  }
}

/**
 * Judges the login once its file is there: a new process first, since the file may not be complete,
 * then the one that was running. False when Codex recognized no account in time.
 */
async function checkLogin(
  checks: Checks,
  running: RunningCodex,
  options: { hadFile: boolean; timeoutMs: number },
): Promise<boolean> {
  let lastError = "none";
  /** Reads the account with a new process, and keeps the error for the detail of the checks. */
  async function readType(): Promise<string | undefined> {
    let type: string | null = null;
    try {
      type = await readTypeOnNewProcess(CODEX_HOME);
    } catch (error) {
      lastError = readMessage(error);
    }
    return type ?? undefined;
  }
  const type = await waitFor(readType, {
    timeoutMs: options.timeoutMs,
    delayMs: POLL_DELAY_MS,
  });
  if (type === undefined) {
    const reason = { reason: `not judged: Codex reports no account with ${LOGIN_FILE}`, lastError };
    checks.absent(RECOGNIZED, reason);
    checks.absent(SEEN_BY_RUNNING, reason);
  } else {
    checks.ok(RECOGNIZED, type === CHATGPT_TYPE, { accountType: type });
    if (options.hadFile) {
      checks.absent(SEEN_BY_RUNNING, "not judged: the login was there before this process");
    } else {
      await checkRunning(checks, running, type);
    }
  }
  // Codex deletes a login that its settings forbid.
  if (existsSync(LOGIN_FILE)) {
    checkFile(checks);
  } else {
    checks.absent(PROTECTED, `${LOGIN_FILE} is gone`);
  }
  return type !== undefined;
}

/** Notes the account before the login, waits for the owner's, then judges it; false without it. */
async function runLogin(
  checks: Checks,
  running: RunningCodex,
  timeoutMs: number,
): Promise<boolean> {
  const hadFile = existsSync(LOGIN_FILE);
  let typeBefore: string | null = null;
  let whyUnchecked = "Codex reports no account";
  const before: Record<string, unknown> = { situation: "the volume holds no login" };
  if (hadFile) {
    before.situation = "the volume already holds a login: this is not the answer without one";
  }
  try {
    typeBefore = await readAccountType(running);
    before.accountType = typeBefore;
  } catch (error) {
    // With a login, Codex asks its server for the workspace: it fails without the network.
    whyUnchecked = readMessage(error);
    before.error = whyUnchecked;
  }
  checks.note("no login recognized", before);
  // Stopping the container ends the wait without anything else being written.
  checks.save();

  if (typeBefore !== null) {
    process.stdout.write(`Already logged in (${typeBefore}): nothing to run.\n`);
  } else if (hadFile) {
    process.stdout.write(
      `A login exists but could not be checked (${z.string().parse(redact(whyUnchecked))}): trying again. ` +
        `If it no longer works, run in another terminal: ${LOGIN_COMMAND}\n`,
    );
  } else {
    process.stdout.write(`Waiting for the login. In another terminal, run: ${LOGIN_COMMAND}\n`);
  }
  const deadline = Date.now() + timeoutMs;
  /** Gives the path of the login once it is there. */
  function findFile(): string | undefined {
    let file: string | undefined;
    if (existsSync(LOGIN_FILE)) {
      file = LOGIN_FILE;
    }
    return file;
  }
  const file = await waitFor(findFile, { timeoutMs, delayMs: POLL_DELAY_MS });
  let isJudged: boolean;
  if (file === undefined) {
    process.stdout.write("No login came in time.\n");
    for (const name of [SEEN_BY_RUNNING, RECOGNIZED, PROTECTED]) {
      checks.absent(name, `no login in ${timeoutMs} ms`);
    }
    isJudged = false;
  } else {
    process.stdout.write("The login is written: checking it.\n");
    isJudged = await checkLogin(checks, running, {
      hadFile,
      timeoutMs: Math.max(MIN_RECOGNITION_TIMEOUT_MS, deadline - Date.now()),
    });
  }
  return isJudged;
}

/** Runs every check; false when a verdict is `ko`, or when no login was judged. */
export async function run(): Promise<boolean> {
  const timeoutMs = z.coerce
    .number()
    .positive()
    .default(DEFAULT_LOGIN_TIMEOUT_MS)
    .parse(process.env[LOGIN_TIMEOUT_VARIABLE]);
  const checks = new Checks(SCENARIO);
  let isJudged: boolean;
  let isSuccess: boolean;
  try {
    writeConfig(CODEX_HOME, [FILE_SETTING, FORCED_SETTING, GOALS_SETTING]);
    await checkKeys(checks);
    const running = await startCodex({
      scenario: SCENARIO,
      home: CODEX_HOME,
      config: START_CONFIG,
    });
    try {
      isJudged = await runLogin(checks, running, timeoutMs);
    } finally {
      await running.stop();
    }
  } finally {
    isSuccess = checks.save();
  }
  return isSuccess && isJudged;
}
