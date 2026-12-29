import { type AgentModel, AgentProvider, log, type QuotaReading } from "@jbwittner/shepod-common";

import type { DiskLock } from "../config/disk-lock.ts";
import type { DriverRules } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import { accountFingerprint } from "./account-fingerprint.ts";
import {
  CodexAccount,
  type CodexAccountValue,
  type CodexModel,
  listModels,
  readAccount,
} from "./codex-account.ts";
import type { CodexLogin } from "./codex-login.ts";
import { CodexLoginTracker, isSameLogin, isSameWorkspace } from "./codex-login-tracker.ts";
import type { CodexProcess, StartCodex } from "./codex-process.ts";
import { QUOTAS_UPDATED_METHOD, readCodexWindows } from "./codex-quotas.ts";
import { type CodexClient, CodexRequestError, waitForEnd } from "./codex-rpc.ts";
import {
  CodexMachineSettingsError,
  restoreCodexConfig,
  restoreCodexInstructions,
} from "./codex-settings.ts";
import { StartFailures } from "./start-failures.ts";
import { StateLog } from "./state-log.ts";

const MINUTE_MS = 60_000;

/** Between two tries for the lock of the disk, or to start despite the settings of the machine. */
const LOCK_RETRY_MS = 5_000;

/** How long Codex may take to say its account. */
const ACCOUNT_TIMEOUT_MS = 20_000;

/** How long a turn waits before it may start. */
const HOLD_TIMEOUT_MS = 300_000;

/** How long a renewal may take: the 45 s that Codex waits for its server, and a margin. */
const RENEWAL_TIMEOUT_MS = 50_000;

/** The least time between two renewals. */
const RENEWAL_RETRY_MS = 600_000;

/** The least time between two restarts for a login that names no workspace: Codex may have made it. */
const DOUBTFUL_RESTART_MS = 30_000;

/** Time left to the access token from which it is renewed, when no turn runs. */
const RENEW_WHEN_IDLE_MS = 30 * MINUTE_MS;

/** The same, even while turns run. */
const RENEW_ANYWAY_MS = 10 * MINUTE_MS;

/** The same, from which Codex may renew by itself, at its start or during a turn. */
const CODEX_RENEWS_MS = 5 * MINUTE_MS;

/** Between two looks at the clock, the login and an account not checked: no timer is set for later. */
const LOOK_INTERVAL_MS = 30_000;

/** Between two readings of the quotas, and the shortest time between them, whatever happens. */
const QUOTAS_INTERVAL_MS = 5 * MINUTE_MS;
const QUOTAS_MIN_INTERVAL_MS = MINUTE_MS;

/** What the agent may miss, for the owner to correct. */
const MissingItem = {
  notStarted: "Codex, which the agent has not started yet",
  lock: "disk already in use by another instance of this agent",
  disk: "disk of this agent: ~/.shepod cannot be used, see the logs",
  machineSettings: "Codex settings of this machine to remove: /etc/codex",
  start: "codex does not start: see the logs of this agent",
  login: 'ChatGPT login: run "codex login --device-auth" in this agent',
  otherLogin: 'ChatGPT login in place of the API key: run "codex login --device-auth"',
  refusedLogin: 'new ChatGPT login, the last one was refused: run "codex login --device-auth"',
} as const;

/** What the user reads when a turn cannot start. */
const ACCOUNT_UNKNOWN_MESSAGE =
  "Codex could not check the ChatGPT account. Try again when the network is back.";
const HELD_BY_TURNS_MESSAGE =
  "The ChatGPT login changed: Codex waits for the turns in progress to end. Answer or stop them, then try again.";
const SETTINGS_MESSAGE =
  "The settings of Codex could not be written in ~/.codex. Check the disk of the agent, then try again.";
const STILL_STARTING_MESSAGE = "Codex is still starting. Try again in a moment.";
const STOPPED_MESSAGE = "The turn was stopped before it started.";

/** What the user reads when a turn comes while the agent shuts down. */
export const CLOSING_MESSAGE = "The agent is stopping.";

/** Where the session is. Only a start, its failure, an end of Codex, a new login and close() move it. */
const Phase = {
  /** Not started. */
  new: "new",
  /** Another instance holds the disk. */
  locking: "locking",
  /** Codex is being started. */
  starting: "starting",
  /** Codex failed or ended: a timer will start it. */
  pausing: "pausing",
  /** Codex answers requests. */
  running: "running",
  /** Codex is being closed, to be started with the new login. */
  stopping: "stopping",
  /** prepareClose() or close() was called; nothing starts any more. */
  closing: "closing",
} as const;

type PhaseValue = (typeof Phase)[keyof typeof Phase];

/** Whether a turn may start now; a refusal says why. */
type Gate = { kind: "open" | "held" | "unconfirmed" } | { kind: "refused"; message: string };

/** What a pass reads of a profile. */
type SoulOwner = Pick<DriverRules, "soul">;

/** What a turn holds from its start to its end. */
export type CodexPass = {
  client: CodexClient;
  /** Resolves when this Codex ends: it answers nothing any more. */
  ended: Promise<void>;
  /**
   * Writes Codex's settings and the SOUL.md of this profile again if they changed; to call right before
   * each start or resumption of a thread. Throws what the user must read when the disk refuses it.
   */
  restoreSettings(profile: SoulOwner | undefined): void;
  /**
   * Gives the place of the turn back; to call whatever its end, and harmless twice. Codex may still
   * run a turn that was given up: it can then be restarted, which ends that turn.
   */
  leave(): void;
};

/** One Codex that runs. A late answer, or a late end of a turn, only changes its own object. */
type RunningCodex = {
  process: CodexProcess;
  /** The login that it uses. */
  held: CodexLogin | undefined;
  /** True until its next answer when it may have renewed its login: at its start, or when asked. */
  mayHaveRenewed: boolean;
  /** Undefined while it is not known, after an error for example. */
  account: CodexAccountValue | undefined;
  /** The account is to be asked for; cleared when the request leaves. */
  isCheckWanted: boolean;
  isChecking: boolean;
  /** The renewal in progress, which never rejects. */
  renewal: Promise<void> | undefined;
  /** The models are to be read; cleared once they were. */
  areModelsWanted: boolean;
  /** The reading of the models in progress, which never rejects. */
  listing: Promise<void> | undefined;
  /** When the quotas were last asked for, and are to be again, as performance.now(). */
  quotasAskedAt: number;
  quotasDueAt: number;
  areQuotasAsked: boolean;
  /** One entry for each turn that has not left. */
  turns: Set<symbol>;
};

/** A turn that waits to start. */
type Waiter = {
  /** How many checks of the account had ended when it came, or when it was last held. */
  endedChecks: number;
  admit: (pass: CodexPass) => void;
  refuse: (message: string) => void;
};

/** What a session needs. */
export type CodexSessionOptions = {
  /** The agent's disk. */
  home: string;
  lock: DiskLock;
  startCodex: StartCodex;
  /** Receives each reading of the quotas; false when it could not be sent. */
  onQuota: (reading: QuotaReading) => boolean;
};

/**
 * Owns the only Codex of an agent, its login and its renewal, and alone decides when a turn may
 * start. Every event changes the state, then calls #update(), which starts one action at most.
 */
export class CodexSession {
  readonly #home: string;
  readonly #lock: DiskLock;
  readonly #startCodex: StartCodex;
  readonly #onQuota: CodexSessionOptions["onQuota"];

  #phase: PhaseValue = Phase.new;
  /** The Codex that runs; undefined in every phase but running, and closing at first. */
  #codex: RunningCodex | undefined;
  /** The start or the stop of Codex in progress, which never rejects. */
  #transition: Promise<void> = Promise.resolve();
  /** Aborted to give up the start in progress; undefined before the first one. */
  #start: AbortController | undefined;
  /** What close() returns. */
  #closed: Promise<void> | undefined;
  readonly #waiters = new Set<Waiter>();
  #retryTimer: NodeJS.Timeout | undefined;
  #lookTimer: NodeJS.Timeout | undefined;
  readonly #login: CodexLoginTracker;
  /** The last list of models, and the login that it was read with. */
  #models: { list: CodexModel[]; login: CodexLogin | undefined } | undefined;

  /** The checks of the account that ended, whatever the answer. */
  #endedChecks = 0;
  /** When the last renewal was tried, and whether it gave a new login. */
  #lastRenewal: { at: number; hasSucceeded: boolean } | undefined;
  /** When Codex last restarted for a login that names no workspace. */
  #lastDoubtfulRestartAt: number | undefined;
  readonly #failures = new StartFailures();
  #hasMachineSettings = false;
  readonly #states = new StateLog();

  /** A session that does nothing until start(). */
  constructor({ home, lock, startCodex, onQuota }: CodexSessionOptions) {
    this.#home = home;
    this.#lock = lock;
    this.#startCodex = startCodex;
    this.#onQuota = onQuota;
    this.#login = new CodexLoginTracker(home);
  }

  /** Takes the lock, starts Codex and asks for the account; never rejects, and tries again by itself. */
  start(): void {
    if (this.#phase === Phase.new) {
      this.#takeLock();
    }
  }

  /**
   * What the agent misses, from the last answer; empty when it is ready, or once started when its
   * account is not known yet.
   */
  missing(): string[] {
    const missing: string[] = [];
    const isLockHeld = this.#lookTimer !== undefined;
    let account: CodexAccountValue | undefined;
    if (this.#codex !== undefined && !this.#isReplaced(this.#codex)) {
      account = this.#codex.account;
    }
    if (this.#phase === Phase.new) {
      missing.push(MissingItem.notStarted);
    } else if (this.#phase === Phase.locking) {
      missing.push(this.#lock.hasFailed ? MissingItem.disk : MissingItem.lock);
    } else if (this.#hasMachineSettings) {
      missing.push(MissingItem.machineSettings);
    } else if (this.#failures.areTooMany) {
      missing.push(MissingItem.start);
    } else if (isLockHeld && !this.#login.hasFile) {
      missing.push(MissingItem.login);
    } else if (account === CodexAccount.other) {
      missing.push(MissingItem.otherLogin);
    } else if (account === CodexAccount.none) {
      missing.push(MissingItem.refusedLogin);
    }
    return missing;
  }

  /**
   * The models of the account; undefined before the first confirmed one, and after a login that may be
   * of another workspace, until its own models are read.
   */
  models(): AgentModel[] | undefined {
    return this.#knownModels()?.map(({ name, efforts }) => ({ name, efforts }));
  }

  /** Whether this model sees images; true for one of which nothing is known. */
  takesImages(model: string): boolean {
    return this.#knownModels()?.find(({ name }) => name === model)?.isTextOnly !== true;
  }

  /** The models of the present login, as Codex gave them; undefined as for models(). */
  #knownModels(): CodexModel[] | undefined {
    const login = this.#login.login;
    const former = this.#models?.login;
    let models: CodexModel[] | undefined;
    if (isSameLogin(login, former) || isSameWorkspace(login, former)) {
      models = this.#models?.list;
    }
    return models;
  }

  /**
   * The same models, read first when they are not known: waits for the reading in progress, or asks
   * once more after a failure. Undefined when that fails too; never rejects.
   */
  async readModels(): Promise<AgentModel[] | undefined> {
    const codex = this.#codex;
    if (this.models() === undefined && codex !== undefined) {
      await this.#listModels(codex);
    }
    return this.models();
  }

  /** The tokens in use and the former ones, for the redaction; the same list while none is new. */
  tokens(): readonly string[] {
    return this.#login.tokens;
  }

  /**
   * Waits until a turn may start, 5 minutes at most; rejects with what the user must read, or at
   * once when the signal is aborted.
   */
  enter(signal: AbortSignal): Promise<CodexPass> {
    return new Promise((resolve, reject) => {
      /** Ends the wait, whatever its result. */
      const stopWaiting = (): void => {
        this.#waiters.delete(waiter);
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
      };
      const waiter: Waiter = {
        endedChecks: this.#endedChecks,
        admit: (pass) => {
          stopWaiting();
          resolve(pass);
        },
        refuse: (message) => {
          stopWaiting();
          reject(new Error(message));
        },
      };
      /** Stops waiting for a turn that is no longer wanted. */
      const onAbort = (): void => {
        waiter.refuse(STOPPED_MESSAGE);
      };
      const timer = setTimeout(() => {
        const isHeldByTurns = this.#codex !== undefined && this.#isReplaced(this.#codex);
        waiter.refuse(isHeldByTurns ? HELD_BY_TURNS_MESSAGE : STILL_STARTING_MESSAGE);
      }, HOLD_TIMEOUT_MS);
      signal.addEventListener("abort", onAbort);
      if (signal.aborted) {
        onAbort();
      } else {
        this.#waiters.add(waiter);
        this.#update();
      }
    });
  }

  /**
   * Resolves when nothing would be lost by an interruption: at once, except around a renewal, for
   * 51 s at most. Interrupt right after, without waiting for anything else.
   */
  async settled(): Promise<void> {
    const codex = this.#codex;
    if (codex !== undefined) {
      const wasJustRenewed = this.#lastRenewal?.hasSucceeded === true && this.#isRenewalRecent();
      // Codex may be renewing by itself, which it does not say: asking makes the end of it known.
      const isRenewalNeeded =
        this.#canRenew(codex) && this.#login.timeLeft() < CODEX_RENEWS_MS && !wasJustRenewed;
      if (isRenewalNeeded) {
        this.#renew(codex);
      }
      await codex.renewal;
    }
  }

  /** The login was refused during a turn: asks for the account again, and holds the new turns. */
  refused(): void {
    const codex = this.#codex;
    if (codex !== undefined) {
      const isRefusalNew = codex.account === CodexAccount.confirmed;
      if (isRefusalNew) {
        codex.account = undefined;
        codex.isCheckWanted = !codex.isChecking;
        this.#update();
      }
    }
  }

  /**
   * The first step of a shutdown, before the end of the turns: refuses those that wait and starts
   * nothing any more. A start in progress is given up, unless Codex may be renewing its login.
   */
  prepareClose(): void {
    if (this.#phase !== Phase.closing) {
      const isStartUseless = this.#phase === Phase.starting && !this.#mayRenewAtStart();
      this.#phase = Phase.closing;
      clearTimeout(this.#retryTimer);
      clearInterval(this.#lookTimer);
      if (isStartUseless) {
        this.#start?.abort();
      }
      this.#update();
    }
  }

  /**
   * Prepares the close if it is not, waits for a start that may renew the login, or for a renewal,
   * then closes Codex and frees the lock. Nothing starts afterwards; never rejects.
   */
  close(): Promise<void> {
    if (this.#closed === undefined) {
      this.prepareClose();
      this.#closed = this.#shutDown();
    }
    return this.#closed;
  }

  /** Ends everything, in an order that never cuts a renewal nor frees the disk of a running Codex. */
  async #shutDown(): Promise<void> {
    await this.#transition;
    await this.settled();
    await this.#codex?.process.close();
    this.#codex = undefined;
    this.#login.stop();
    this.#lock.release();
  }

  /** Applies a change: starts the action that it calls for, then answers the turns that wait. */
  #update(): void {
    this.#advance();
    let isCheckWanted = false;
    for (const waiter of this.#waiters) {
      const gate = this.#gate();
      if (gate.kind === "refused") {
        waiter.refuse(gate.message);
      } else if (gate.kind === "open" && this.#codex !== undefined) {
        waiter.admit(this.#admit(this.#codex));
      } else if (gate.kind === "unconfirmed") {
        if (this.#endedChecks > waiter.endedChecks) {
          waiter.refuse(ACCOUNT_UNKNOWN_MESSAGE);
        } else {
          isCheckWanted = true;
        }
      } else {
        // Held: only a check that ends once nothing else holds the turn says that it cannot start.
        waiter.endedChecks = this.#endedChecks;
      }
    }
    if (isCheckWanted && this.#codex?.isChecking === false) {
      this.#codex.isCheckWanted = true;
      this.#advance();
    }
  }

  /** The only place that decides whether a turn may start. */
  #gate(): Gate {
    const codex = this.#codex;
    const [missingItem] = this.missing();
    // Before the start, a turn waits: nobody has anything to correct yet.
    const isToCorrect = missingItem !== undefined && this.#phase !== Phase.new;
    let gate: Gate;
    if (this.#phase === Phase.closing) {
      gate = { kind: "refused", message: CLOSING_MESSAGE };
    } else if (isToCorrect) {
      gate = {
        kind: "refused",
        message: `The agent is not ready, to correct: ${missingItem}.`,
      };
    } else if (codex === undefined || codex.renewal !== undefined || this.#isReplaced(codex)) {
      gate = { kind: "held" };
    } else if (codex.account === CodexAccount.confirmed) {
      gate = { kind: "open" };
    } else {
      gate = { kind: "unconfirmed" };
    }
    return gate;
  }

  /** Counts a turn on this Codex, and gives its pass. */
  #admit(codex: RunningCodex): CodexPass {
    const turn = Symbol("turn");
    codex.turns.add(turn);
    return {
      client: codex.process.client,
      ended: codex.process.ended,
      restoreSettings: (profile) => {
        this.#restoreSettings(profile);
      },
      leave: () => {
        if (codex.turns.delete(turn)) {
          this.#update();
        }
      },
    };
  }

  /** Does what restoreSettings() of a pass says; logs why when the disk refuses it. */
  #restoreSettings(profile: SoulOwner | undefined): void {
    try {
      restoreCodexConfig(this.#home);
      restoreCodexInstructions(this.#home, profile);
      this.#states.recover("settings", "the settings of codex can be written again");
    } catch (error: unknown) {
      const errorCode = (error as NodeJS.ErrnoException).code ?? describeError(error).name;
      const message = "the settings of codex were not written again: a turn failed";
      this.#states.report("settings", "error", message, { errorCode });
      throw new Error(SETTINGS_MESSAGE, { cause: error });
    }
  }

  /** The only place that acts on a Codex that runs: at most one action, the most urgent first. */
  #advance(): void {
    const codex = this.#codex;
    const isFree =
      this.#phase === Phase.running && codex !== undefined && codex.renewal === undefined;
    if (isFree) {
      // Now: no request may leave for a login that was just replaced.
      this.#login.read();
      if (this.#isReplaced(codex)) {
        // No renewal meanwhile: Codex would write the tokens of the former login over the new one.
        let message = "the ChatGPT login changed: codex restarts once no turn runs";
        if (this.#login.login === undefined) {
          message = "the ChatGPT login is gone: codex restarts once no turn runs";
        }
        this.#states.report("login", "info", message);
        if (codex.turns.size === 0) {
          this.#replaceCodex(codex);
        }
      } else if (codex.isCheckWanted) {
        void this.#check(codex);
      } else if (!codex.isChecking && this.#isRenewalDue(codex)) {
        // Not during a check: the first one ends after the renewal that Codex makes at its start.
        this.#renew(codex);
      }
    }
  }

  /** Takes the lock, then starts what needs the disk; tries again later when another has it. */
  #takeLock(): void {
    if (this.#lock.tryLock()) {
      this.#states.recover("lock", "the disk is free: codex starts");
      this.#lookTimer = setInterval(() => {
        this.#look();
      }, LOOK_INTERVAL_MS);
      this.#launch();
    } else {
      this.#phase = Phase.locking;
      let message = "codex waits for the disk, which another instance uses";
      if (this.#lock.hasFailed) {
        message = "codex waits for the disk, which cannot be locked";
      }
      this.#states.report("lock", "warn", message);
      this.#retryTimer = setTimeout(() => {
        this.#takeLock();
      }, LOCK_RETRY_MS);
    }
  }

  /** Starts Codex, and says so by the phase at once. */
  #launch(): void {
    this.#phase = Phase.starting;
    this.#transition = this.#startProcess();
  }

  /** Starts Codex with the login of the disk; never rejects: a failure is tried again later. */
  async #startProcess(): Promise<void> {
    try {
      this.#login.watch(() => {
        this.#update();
      });
      this.#login.changeCount = 0;
      const held = this.#login.login;
      const mayHaveRenewed = this.#login.timeLeft() < CODEX_RENEWS_MS;
      const start = new AbortController();
      this.#start = start;
      const process = await this.#startCodex(this.#home, start.signal);
      const codex: RunningCodex = {
        process,
        held,
        mayHaveRenewed,
        account: undefined,
        isCheckWanted: true,
        isChecking: false,
        renewal: undefined,
        areModelsWanted: false,
        listing: undefined,
        quotasAskedAt: 0,
        quotasDueAt: 0,
        areQuotasAsked: false,
        turns: new Set(),
      };
      this.#codex = codex;
      this.#hasMachineSettings = false;
      void process.ended.then(() => {
        this.#onEnd(codex);
      });
      process.client.onNotification((method) => {
        if (method === QUOTAS_UPDATED_METHOD) {
          hastenQuotas(codex);
        }
      });
      if (this.#phase === Phase.starting) {
        this.#phase = Phase.running;
      }
    } catch (error: unknown) {
      if (this.#phase === Phase.starting) {
        this.#onStartFailure(error);
      }
    }
    this.#update();
  }

  /** Logs why Codex did not start, and arms the next try. */
  #onStartFailure(error: unknown): void {
    this.#hasMachineSettings = error instanceof CodexMachineSettingsError;
    const { name, message } = describeError(error);
    if (this.#hasMachineSettings) {
      this.#states.report("start", "error", message);
      this.#pause(LOCK_RETRY_MS);
    } else {
      let reason = message;
      if (error instanceof CodexRequestError) {
        // Its message is Codex's own.
        reason = `${name} ${error.code}`;
      }
      this.#states.report("start", "error", "codex did not start: tried again", { reason });
      this.#pause(this.#failures.add());
    }
  }

  /** Starts Codex again when it ended by itself; does nothing for one that Shepod closed. */
  #onEnd(codex: RunningCodex): void {
    if (this.#codex === codex) {
      this.#codex = undefined;
      if (this.#phase === Phase.running) {
        this.#states.report("start", "warn", "codex ended: started again");
        this.#pause(this.#failures.add());
        this.#update();
      }
    }
  }

  /** Starts Codex after this delay. */
  #pause(delayMs: number): void {
    this.#phase = Phase.pausing;
    this.#retryTimer = setTimeout(() => {
      this.#launch();
    }, delayMs);
  }

  /** Closes this Codex, which no turn uses, then starts another one. */
  #replaceCodex(codex: RunningCodex): void {
    if (this.#isLoginDoubtful()) {
      this.#lastDoubtfulRestartAt = Date.now();
    }
    this.#phase = Phase.stopping;
    this.#codex = undefined;
    this.#states.forget("account");
    this.#transition = codex.process.close().then(() => {
      if (this.#phase === Phase.stopping) {
        this.#states.forget("login");
        this.#launch();
      }
    });
  }

  /** Looks again at the login, the clock, the quotas, and what Codex could not say: its account, its models. */
  #look(): void {
    this.#login.read();
    const codex = this.#codex;
    if (codex?.account === undefined && codex?.isChecking === false) {
      codex.isCheckWanted = true;
    }
    this.#update();
    if (codex?.areModelsWanted === true) {
      void this.#listModels(codex);
    }
    if (codex !== undefined) {
      void this.#readQuotas(codex);
    }
  }

  /** Tells whether Codex uses exactly the login of the disk. */
  #holdsLogin(codex: RunningCodex): boolean {
    return isSameLogin(this.#login.login, codex.held);
  }

  /**
   * Tells whether Codex may renew its login at a start in progress: when the token ends soon, with a
   * margin since the start, or does not say when. The login of the disk is read now: it may be new.
   */
  #mayRenewAtStart(): boolean {
    this.#login.read();
    const { login, hasFile } = this.#login;
    const isExpiryKnown = login?.expiresAt !== undefined;
    return hasFile && (!isExpiryKnown || this.#login.timeLeft() < RENEW_ANYWAY_MS);
  }

  /** Tells whether the login of the disk names no workspace: it may be Codex's own or a new one. */
  #isLoginDoubtful(): boolean {
    const { login } = this.#login;
    return login !== undefined && login.workspace === undefined;
  }

  /** Tells whether Codex must restart to use the login of the disk. */
  #isReplaced(codex: RunningCodex): boolean {
    // Its first answer tells whether the change is its own.
    const isUndecided = codex.mayHaveRenewed && isSameWorkspace(this.#login.login, codex.held);
    // Codex may renew at each start, when the clock is ahead: turns must run between two restarts.
    const isTooSoon =
      this.#isLoginDoubtful() && isRecent(this.#lastDoubtfulRestartAt, DOUBTFUL_RESTART_MS);
    return !this.#holdsLogin(codex) && !isUndecided && !isTooSoon;
  }

  /** Takes the login of the disk for the one that Codex uses, after a renewal that it made. */
  #adoptLogin(codex: RunningCodex): void {
    // Two changes, or another workspace: the owner logged in meanwhile, and Codex does not know it.
    const { login, changeCount } = this.#login;
    if (changeCount <= 1 && isSameWorkspace(login, codex.held)) {
      codex.held = login;
    }
  }

  /** Asks Codex for its account; an error leaves it unknown. Never rejects. */
  async #check(codex: RunningCodex): Promise<void> {
    codex.isCheckWanted = false;
    codex.isChecking = true;
    try {
      const account = await readAccount(codex.process.client, false, ACCOUNT_TIMEOUT_MS);
      this.#receiveAccount(codex, account);
    } catch (error: unknown) {
      await this.#receiveFailure(codex, error);
    }
    codex.isChecking = false;
    if (this.#codex === codex) {
      this.#endedChecks += 1;
      this.#update();
      // After the update, which may start a renewal: the quotas then wait for its end.
      void this.#readQuotas(codex);
    }
  }

  /** Asks Codex to renew its login, if the disk can take the new one; restarts it for another login. */
  #renew(codex: RunningCodex): void {
    // Now: a login made just before would be lost under the tokens of the former one. One made during
    // the renewal may still be: the documentation says to stop the agent to change its account.
    this.#login.read();
    if (!this.#holdsLogin(codex)) {
      this.#advance();
    } else {
      this.#lastRenewal = { at: Date.now(), hasSucceeded: false };
      // A full disk would lose the session: the server takes the former token, the new one is lost.
      const errorCode = this.#login.tryWrite();
      if (errorCode === undefined) {
        this.#states.recover("disk", "the codex folder can be written again");
        this.#login.changeCount = 0;
        codex.renewal = this.#finishRenewal(codex);
      } else {
        const message = "the ChatGPT login is not renewed: its folder cannot be written";
        this.#states.report("disk", "error", message, { errorCode });
      }
    }
  }

  /** Waits for the renewal, then checks that the login changed. Never rejects. */
  async #finishRenewal(codex: RunningCodex): Promise<void> {
    let account: CodexAccountValue | undefined;
    try {
      account = await readAccount(codex.process.client, true, RENEWAL_TIMEOUT_MS);
    } catch (error: unknown) {
      await this.#receiveFailure(codex, error);
    }
    // Now: the event of the folder may come later.
    this.#login.read();
    const hasChanged = this.#login.changeCount > 0;
    if (account !== undefined) {
      codex.mayHaveRenewed = true;
      this.#receiveAccount(codex, account);
    }
    // From now on, a change that nobody explains is a new login.
    codex.mayHaveRenewed = false;
    const hasSucceeded = hasChanged && this.#holdsLogin(codex);
    this.#lastRenewal = { at: Date.now(), hasSucceeded };
    if (hasSucceeded) {
      log("info", "the ChatGPT login was renewed");
    } else if (!hasChanged) {
      log("warn", "the ChatGPT login did not change after its renewal: asked again later");
    }
    codex.renewal = undefined;
    if (this.#codex === codex) {
      this.#endedChecks += 1;
      this.#update();
      // After the update, which may start a renewal: the quotas then wait for its end.
      void this.#readQuotas(codex);
    }
  }

  /** Keeps what Codex says of its account, and reads its models again when it is confirmed. */
  #receiveAccount(codex: RunningCodex, account: CodexAccountValue): void {
    if (this.#codex === codex) {
      this.#onAnswer(codex);
      codex.account = account;
      if (codex.mayHaveRenewed) {
        this.#login.read();
        codex.mayHaveRenewed = false;
        if (account === CodexAccount.confirmed) {
          this.#adoptLogin(codex);
        }
      }
      if (account === CodexAccount.confirmed) {
        this.#states.report("account", "info", "the ChatGPT account is confirmed");
        codex.areModelsWanted = true;
        void this.#listModels(codex);
      } else if (account === CodexAccount.other) {
        this.#states.report("account", "warn", "the login of codex is not one of ChatGPT");
      } else if (this.#login.hasFile) {
        this.#states.report("account", "warn", "the ChatGPT login was refused: log in again");
      } else {
        this.#states.report("account", "warn", "codex waits for a ChatGPT login");
      }
    }
  }

  /** Forgets the failures of the start: Codex answered, even by a refusal. */
  #onAnswer(codex: RunningCodex): void {
    if (this.#codex === codex) {
      this.#failures.clear();
      this.#states.recover("start", "codex answers");
    }
  }

  /** Logs that the account is not known, without the words of Codex, unless Codex ended. */
  async #receiveFailure(codex: RunningCodex, error: unknown): Promise<void> {
    let reason = describeError(error).name;
    if (error instanceof CodexRequestError) {
      reason = `${reason} ${error.code}`;
      this.#onAnswer(codex);
    } else {
      // No turn may enter a Codex that is ending.
      await waitForEnd(codex.process.ended);
    }
    if (this.#codex === codex) {
      const message = "the ChatGPT account could not be checked";
      this.#states.report("account", "warn", message, { reason });
    }
  }

  /** Reads the models of the account, or waits for the reading in progress. Never rejects. */
  async #listModels(codex: RunningCodex): Promise<void> {
    this.#login.read();
    const canAsk = this.#codex === codex && this.#holdsLogin(codex) && codex.listing === undefined;
    if (canAsk) {
      codex.listing = this.#finishListing(codex);
    }
    await codex.listing;
  }

  /** Waits for the models, and keeps them; a failure keeps the last list. Never rejects. */
  async #finishListing(codex: RunningCodex): Promise<void> {
    try {
      const list = await listModels(codex.process.client);
      if (this.#codex === codex) {
        this.#models = { list, login: codex.held };
        codex.areModelsWanted = false;
        this.#states.recover("models", "the models of codex were read");
      }
    } catch (error: unknown) {
      if (this.#codex === codex) {
        const reason = describeError(error).name;
        this.#states.report("models", "warn", "the models of codex could not be read", {
          reason,
        });
      }
    }
    codex.listing = undefined;
  }

  /**
   * Reads the quotas when they are due and gives them, unless the login changed meanwhile. A failure is
   * only logged, and tried again later. Never rejects.
   */
  async #readQuotas(codex: RunningCodex): Promise<void> {
    if (this.#canReadQuotas(codex)) {
      codex.areQuotasAsked = true;
      codex.quotasAskedAt = performance.now();
      codex.quotasDueAt = codex.quotasAskedAt + QUOTAS_INTERVAL_MS;
      let isSettled = false;
      try {
        const windows = await readCodexWindows(codex.process.client);
        this.#login.read();
        const workspace = this.#login.login?.workspace;
        const isStillUsed = this.#codex === codex && this.#holdsLogin(codex);
        if (isStillUsed && workspace !== undefined && windows.length > 0) {
          const account = accountFingerprint(AgentProvider.codex, workspace);
          isSettled = this.#onQuota({ account, windows });
          this.#states.recover("quotas", "the quotas of codex were read");
        } else if (isStillUsed) {
          this.#states.report("quotas", "warn", "the quotas of codex ignored: none can be read");
          // Asked again no sooner: the next answer would most likely be the same.
          isSettled = true;
        }
      } catch (error: unknown) {
        if (this.#codex === codex) {
          const reason = describeError(error).name;
          this.#states.report("quotas", "warn", "the quotas of codex could not be read", {
            reason,
          });
        }
      }
      if (!isSettled) {
        hastenQuotas(codex);
      }
      codex.areQuotasAsked = false;
    }
  }

  /** Tells whether to ask for the quotas now; never while Codex could renew its login because of it. */
  #canReadQuotas(codex: RunningCodex): boolean {
    this.#login.read();
    const isDue = performance.now() >= codex.quotasDueAt && !codex.areQuotasAsked;
    const isInUse = this.#codex === codex && this.#phase === Phase.running;
    const isLoginReady =
      codex.account === CodexAccount.confirmed &&
      codex.renewal === undefined &&
      this.#holdsLogin(codex) &&
      this.#login.login?.expiresAt !== undefined &&
      this.#login.timeLeft() >= CODEX_RENEWS_MS;
    // Without a workspace, two logins of one account would seem to be two accounts.
    return isDue && isInUse && isLoginReady && this.#login.login.workspace !== undefined;
  }

  /** Tells whether a renewal may be asked: none is in progress, and Codex holds the login of the disk. */
  #canRenew(codex: RunningCodex): boolean {
    const mayWork = codex.account === undefined || codex.account === CodexAccount.confirmed;
    return codex.renewal === undefined && mayWork && this.#holdsLogin(codex);
  }

  /** Tells whether the last renewal is too recent for another one. */
  #isRenewalRecent(): boolean {
    return isRecent(this.#lastRenewal?.at, RENEWAL_RETRY_MS);
  }

  /** Tells whether to renew now: early when no turn runs, later whatever runs. */
  #isRenewalDue(codex: RunningCodex): boolean {
    const marginMs = codex.turns.size === 0 ? RENEW_WHEN_IDLE_MS : RENEW_ANYWAY_MS;
    return this.#canRenew(codex) && this.#login.timeLeft() <= marginMs && !this.#isRenewalRecent();
  }
}

/** Has the quotas of this Codex read again as soon as the shortest time since the last reading allows it. */
function hastenQuotas(codex: RunningCodex): void {
  codex.quotasDueAt = Math.min(codex.quotasDueAt, codex.quotasAskedAt + QUOTAS_MIN_INTERVAL_MS);
}

/** Tells whether this happened less than this time ago; not when the clock went back since. */
function isRecent(at: number | undefined, durationMs: number): boolean {
  const elapsedMs = Date.now() - (at ?? Number.NEGATIVE_INFINITY);
  return elapsedMs >= 0 && elapsedMs < durationMs;
}
