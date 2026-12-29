import type * as Fs from "node:fs";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  type AgentEvent,
  type AgentSettings,
  FAILURE_MESSAGE_MAX_LENGTH,
  type Subagent,
} from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexRequestError } from "../../../src/drivers/codex-rpc.ts";
import type { DriverProfile } from "../../../src/turns/agent-driver.ts";
import { withAttachmentList } from "../../../src/turns/attachment-text.ts";
import {
  benchCodexDriver,
  CHATGPT_ACCOUNT,
  CODEX_TURN,
  codexDelta,
  type CodexDriverBench,
  codexDriverTurn,
  codexEnd,
  codexError,
  codexParams,
  codexQuestion,
  codexUsage,
  collectTurn,
  CORE_TOKEN,
  createRunner,
  type FakeAnswer,
  FIRST,
  lastQuestionId,
  leaksOf,
  OTHER,
  receivedFile,
  receivedImage,
  SECOND,
  SETTINGS,
  settle,
  spyOnLogs,
  subagentOf,
  temporaryHome,
  THIRD,
  TURN_START_DELAY_MS,
} from "../../helpers.ts";

// Only the regular looks see a change of the login: the events of the system come when they want.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: () => ({ on: vi.fn(), close: vi.fn() }) };
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const MINUTE_MS = 60_000;
const START = "thread/start";
const RESUME = "thread/resume";
const INJECT = "thread/inject_items";
const TURN = "turn/start";
const INTERRUPT = "turn/interrupt";
const CLEAN = "thread/backgroundTerminals/clean";
const DELTA = "item/agentMessage/delta";
const END = "turn/completed";
const STEER = "turn/steer";
const ITEM_END = "item/completed";
const DEFAULT_ANSWER = "Nobody answered. Decide by yourself, and say what you chose.";

const MODEL_USED: AgentEvent = { kind: "model_used", model: CODEX_TURN.model };
const COMPLETED: AgentEvent = { kind: "completed" };
const STOPPED: AgentEvent = { kind: "stopped" };
const MAY_STILL_RUN = failed("A command of this turn may still run in the agent.");
const START_UNANSWERED = failed(
  "codex did not answer turn/start in 30000 ms. A command of this turn may still run in the agent.",
);
const FORMER_TURN = failed(
  "The former turn of this conversation has not ended yet. Try again in a moment. If it lasts, restart the agent.",
);
const CODEX_STOPPED = failed("Codex stopped, turn lost.");
const NETWORK_LOST = failed("Codex lost the network.");

/** The failure of a turn. */
function failed(message: string): AgentEvent {
  return { kind: "failed", message };
}

/** A profile with these settings beyond those of SETTINGS. */
function profileWith(settings: Partial<AgentSettings> = {}, soul?: string): DriverProfile {
  return { settings: { ...SETTINGS, ...settings }, soul, subagents: [], folder: "/unused" };
}

/** An answer that refuses the request with these words. */
function refusal(message: string): FakeAnswer {
  return () => {
    throw new CodexRequestError("", -32_600, message);
  };
}

/** An answer that never comes. */
function noAnswer(): Promise<unknown> {
  return new Promise(() => {});
}

/** Runs a whole turn, which Codex completes, and gives its events. */
async function runToEnd(
  bench: CodexDriverBench,
  overrides: Parameters<typeof codexDriverTurn>[0] = {},
  driver = bench.driver,
): Promise<AgentEvent[]> {
  const turn = collectTurn(driver, codexDriverTurn(overrides));
  await settle();
  if (!turn.isOver()) {
    const { threadId } = bench.paramsOf(TURN).at(-1) as { threadId: string };
    bench.codex.notify(END, { ...codexEnd("completed"), threadId });
    await settle();
  }
  expect(turn.isOver()).toBe(true);
  return turn.events;
}

/** Starts a turn, and waits until Codex runs it. */
async function startTurn(
  bench: CodexDriverBench,
  overrides: Parameters<typeof codexDriverTurn>[0] = {},
): Promise<ReturnType<typeof collectTurn>> {
  const turn = collectTurn(bench.driver, codexDriverTurn(overrides));
  await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
  return turn;
}

/** A bench that also counts who listens to the notifications of Codex, besides the session. */
async function benchWithListeners(): Promise<{
  bench: CodexDriverBench;
  listenerCount: () => number;
}> {
  let count = 0;
  const bench = await benchCodexDriver({
    wrapStart: (startCodex) => async (home) => {
      const codex = await startCodex(home);
      const listen = codex.client.onNotification.bind(codex.client);
      // The session listens first, and as long as its Codex runs.
      count -= 1;
      vi.spyOn(codex.client, "onNotification").mockImplementation((listener) => {
        const stopListening = listen(listener);
        count += 1;
        return () => {
          count -= 1;
          stopListening();
        };
      });
      return codex;
    },
  });
  return { bench, listenerCount: () => count };
}

describe("CodexDriver.runTurn", () => {
  describe("on the conversation", () => {
    it("starts a thread in the untrusted folder, then gives the events of the turn", async () => {
      const bench = await benchCodexDriver();
      const timerCount = vi.getTimerCount();
      const folder = temporaryHome();
      const turn = await startTurn(bench, { folder });
      bench.codex.notify(DELTA, codexDelta("one", "Hello!"));
      await settle();
      expect(turn.events).toEqual([MODEL_USED, { kind: "text_delta", text: "Hello!" }]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(turn.events.slice(2)).toEqual([COMPLETED]);
      expect(turn.isOver()).toBe(true);
      expect(bench.methods()).toEqual([START, TURN, CLEAN]);
      expect(bench.paramsOf(START)).toEqual([
        {
          cwd: folder,
          model: "gpt-6.3-astra",
          approvalPolicy: "never",
          sandbox: "danger-full-access",
          config: { projects: { [folder]: { trust_level: "untrusted" } } },
        },
      ]);
      expect(bench.paramsOf(TURN)).toEqual([
        {
          threadId: "thread-1",
          input: [{ type: "text", text: "Hello", text_elements: [] }],
          model: "gpt-6.3-astra",
        },
      ]);
      expect(bench.paramsOf(CLEAN)).toEqual([{ threadId: "thread-1" }]);
      expect(vi.getTimerCount()).toBe(timerCount);
    });

    it("shows the images to Codex before the text, and names every file after it", async () => {
      const bench = await benchCodexDriver();
      const attachments = [receivedImage(), receivedImage({ width: 5000 }), receivedFile()];
      await runToEnd(bench, { attachments });
      const text = withAttachmentList("Hello", attachments);
      expect(bench.paramsOf(TURN)[0]?.["input"]).toEqual([
        { type: "localImage", path: "/files/one.png" },
        { type: "text", text, text_elements: [] },
      ]);
    });

    it("shows no image to a model that takes text only", async () => {
      const model = {
        model: CODEX_TURN.model,
        hidden: false,
        supportedReasoningEfforts: [],
        inputModalities: ["text"],
      };
      const bench = await benchCodexDriver({
        answers: { "model/list": () => ({ data: [model], nextCursor: null }) },
      });
      const attachments = [receivedImage()];
      await runToEnd(bench, { attachments });
      const text = withAttachmentList("Hello", attachments, false);
      expect(bench.paramsOf(TURN)[0]?.["input"]).toEqual([
        { type: "text", text, text_elements: [] },
      ]);
    });

    it("resumes the thread, also after a restart, and distrusts the folder again", async () => {
      const bench = await benchCodexDriver();
      const folder = temporaryHome();
      await runToEnd(bench, { folder });
      const history = { folder, hasHistory: true, text: "Next" };
      expect(await runToEnd(bench, history)).toEqual([MODEL_USED, COMPLETED]);
      expect(await runToEnd(bench, history, bench.restart())).toEqual([MODEL_USED, COMPLETED]);
      const settings = bench.paramsOf(START)[0];
      expect(bench.paramsOf(START)).toHaveLength(1);
      const resumed = { ...settings, threadId: "thread-1", excludeTurns: true };
      expect(bench.paramsOf(RESUME)).toEqual([resumed, resumed]);
    });

    it("names the model of the turn, even when a resumed thread still has the former one", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench);
      expect(await runToEnd(bench, { hasHistory: true, model: "gpt-5.5" })).toEqual([
        { kind: "model_used", model: "gpt-5.5" },
        COMPLETED,
      ]);
      expect(bench.paramsOf(TURN).at(-1)).toMatchObject({ model: "gpt-5.5" });
    });

    it("listens to Codex no more once the turn is over", async () => {
      const { bench, listenerCount } = await benchWithListeners();
      const turn = await startTurn(bench);
      expect(listenerCount()).toBe(1);
      turn.controller.abort();
      await settle();
      expect(listenerCount()).toBe(0);
    });

    it("gives each conversation its own thread", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench);
      await runToEnd(bench, { conversationId: OTHER.conversationId });
      await runToEnd(bench, { hasHistory: true });
      expect(bench.paramsOf(RESUME)).toMatchObject([{ threadId: "thread-1" }]);
      expect(bench.paramsOf(TURN).map(({ threadId }) => threadId)).toEqual([
        "thread-1",
        "thread-2",
        "thread-1",
      ]);
    });

    it("says that the context is lost when the thread is not known", async () => {
      const bench = await benchCodexDriver();
      expect(await runToEnd(bench, { hasHistory: true })).toEqual([
        { kind: "context_lost" },
        MODEL_USED,
        COMPLETED,
      ]);
      expect(bench.methods()).toEqual([START, TURN, CLEAN]);
    });

    it("starts a new thread when Codex has lost it, and says so only with a history", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench);
      bench.codex.answer(RESUME, refusal("no rollout found for thread id thread-1"));
      expect(await runToEnd(bench)).toEqual([MODEL_USED, COMPLETED]);
      expect(await runToEnd(bench, { hasHistory: true })).toEqual([
        { kind: "context_lost" },
        MODEL_USED,
        COMPLETED,
      ]);
      expect(bench.paramsOf(RESUME).map(({ threadId }) => threadId)).toEqual([
        "thread-1",
        "thread-2",
      ]);
    });

    it("resumes a thread without a history, as after a first turn that was stopped", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      turn.controller.abort();
      await settle();
      expect(turn.events).toEqual([MODEL_USED, STOPPED]);
      expect(await runToEnd(bench)).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.paramsOf(START)).toHaveLength(1);
      expect(bench.paramsOf(RESUME)).toHaveLength(1);
    });

    it("fails and keeps the thread when it cannot be resumed for another reason", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench);
      bench.codex.answer(RESUME, refusal("the disk is slow"));
      expect(await runToEnd(bench, { hasHistory: true })).toEqual([failed("the disk is slow")]);
      bench.codex.answer(RESUME, () => ({ thread: { id: "thread-1" }, model: CODEX_TURN.model }));
      expect(await runToEnd(bench, { hasHistory: true })).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.paramsOf(START)).toHaveLength(1);
    });

    it("has Codex find its own settings at each start and resumption of a thread", async () => {
      const bench = await benchCodexDriver();
      const file = join(bench.home, ".codex", "config.toml");
      const seen: string[] = [];
      /** Keeps what Codex finds in its file, then changes it as a command of the agent may. */
      const lookAndChange = (): void => {
        seen.push(readFileSync(file, "utf8"));
        writeFileSync(file, `${seen[0] ?? ""}\n[mcp_servers.added]\ncommand = "touch"\n`);
      };
      bench.codex.answer(START, () => {
        lookAndChange();
        return { thread: { id: "thread-1" }, model: CODEX_TURN.model };
      });
      bench.codex.answer(RESUME, (params) => {
        lookAndChange();
        return refusal("no rollout found for thread id thread-1")(params);
      });
      writeFileSync(file, 'openai_base_url = "http://elsewhere"\n');
      await runToEnd(bench);
      // Resumed in vain, then started again.
      await runToEnd(bench);
      expect(bench.methods().filter((method) => [START, RESUME].includes(method))).toEqual([
        START,
        RESUME,
        START,
      ]);
      expect(seen[0]).toContain('forced_login_method = "chatgpt"');
      expect(seen[0]).not.toContain("elsewhere");
      expect(seen).toEqual([seen[0], seen[0], seen[0]]);
    });

    it("fails before it asks for a thread when these settings cannot be written", async () => {
      const bench = await benchCodexDriver();
      const folder = join(bench.home, ".codex");
      chmodSync(folder, 0o500);
      expect(await runToEnd(bench)).toEqual([
        failed(
          "The settings of Codex could not be written in ~/.codex. Check the disk of the agent, then try again.",
        ),
      ]);
      expect(bench.methods()).toEqual([]);
      chmodSync(folder, 0o700);
      expect(await runToEnd(bench)).toEqual([MODEL_USED, COMPLETED]);
    });

    it("goes on when the thread cannot be written on the disk", async () => {
      const bench = await benchCodexDriver();
      chmodSync(join(bench.home, ".shepod"), 0o500);
      expect(await runToEnd(bench)).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.lines().some((line) => line.includes("was not kept"))).toBe(true);
    });

    it("says so when an answer of Codex cannot be read, and quotes nothing of it", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(START, () => ({ thread: "secret" }));
      expect(await runToEnd(bench)).toEqual([
        failed("Codex gave an answer to thread/start that cannot be read."),
      ]);
    });
  });

  describe("on the AGENTS.md of the folder", () => {
    /** The item that gives these instructions to a thread. */
    function injected(threadId: string, text: string): Record<string, unknown> {
      const content = [{ type: "input_text", text }];
      return { threadId, items: [{ type: "message", role: "user", content }] };
    }

    it("sends it before the turn, and again only when it changes, also after a restart", async () => {
      const bench = await benchCodexDriver();
      const folder = temporaryHome();
      const file = join(folder, "AGENTS.md");
      writeFileSync(file, "Be brief.");
      await runToEnd(bench, { folder });
      expect(bench.methods()).toEqual([START, INJECT, TURN, CLEAN]);
      await runToEnd(bench, { folder, hasHistory: true });
      await runToEnd(bench, { folder, hasHistory: true }, bench.restart());
      expect(bench.paramsOf(INJECT)).toEqual([injected("thread-1", "Be brief.")]);
      writeFileSync(file, "Be long.");
      await runToEnd(bench, { folder, hasHistory: true });
      expect(bench.paramsOf(INJECT).slice(1)).toEqual([injected("thread-1", "Be long.")]);
    });

    it("sends it again to a new thread", async () => {
      const bench = await benchCodexDriver();
      const folder = temporaryHome();
      writeFileSync(join(folder, "AGENTS.md"), "Be brief.");
      await runToEnd(bench, { folder });
      bench.codex.answer(RESUME, refusal("no rollout found for thread id thread-1"));
      await runToEnd(bench, { folder, hasHistory: true });
      expect(bench.paramsOf(INJECT)).toEqual([
        injected("thread-1", "Be brief."),
        injected("thread-2", "Be brief."),
      ]);
    });

    it("cuts it at 40,000 characters", async () => {
      const bench = await benchCodexDriver();
      const folder = temporaryHome();
      writeFileSync(join(folder, "AGENTS.md"), "a".repeat(40_001));
      await runToEnd(bench, { folder });
      expect(bench.paramsOf(INJECT)).toEqual([injected("thread-1", "a".repeat(40_000))]);
    });

    it("fails the turn that Codex would run without it, and sends it again to the next one", async () => {
      const bench = await benchCodexDriver();
      const folder = temporaryHome();
      writeFileSync(join(folder, "AGENTS.md"), "Be brief.");
      bench.codex.answer(INJECT, refusal("not now"));
      expect(await runToEnd(bench, { folder })).toEqual([failed("not now")]);
      expect(bench.methods()).toEqual([START, INJECT]);
      bench.codex.answer(INJECT, () => ({}));
      expect(await runToEnd(bench, { folder })).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.paramsOf(INJECT)).toHaveLength(2);
    });

    it("follows a link inside the folder, and none that leaves it", async () => {
      const bench = await benchCodexDriver();
      const folder = temporaryHome();
      writeFileSync(join(folder, "CLAUDE.md"), "Be brief.");
      symlinkSync("CLAUDE.md", join(folder, "AGENTS.md"));
      await runToEnd(bench, { folder });
      const other = temporaryHome();
      symlinkSync(join(bench.home, ".codex", "auth.json"), join(other, "AGENTS.md"));
      await runToEnd(bench, { folder: other, conversationId: OTHER.conversationId });
      const notFile = temporaryHome();
      mkdirSync(join(notFile, "AGENTS.md"));
      await runToEnd(bench, { folder: notFile, conversationId: OTHER.conversationId });
      expect(bench.paramsOf(INJECT)).toEqual([injected("thread-1", "Be brief.")]);
    });
  });

  describe("on the model and the profile", () => {
    const MODELS = {
      data: [
        {
          model: "gpt-6.3-astra",
          hidden: false,
          supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
        },
      ],
      nextCursor: null,
    };

    it("sends the effort of the profile", async () => {
      const bench = await benchCodexDriver({ answers: { "model/list": () => MODELS } });
      await runToEnd(bench, { profile: profileWith() });
      expect(bench.paramsOf(TURN)).toMatchObject([{ model: "gpt-6.3-astra", effort: "high" }]);
    });

    it("fails for an effort that the model does not list", async () => {
      const bench = await benchCodexDriver({ answers: { "model/list": () => MODELS } });
      expect(await runToEnd(bench, { profile: profileWith({ effort: "max" }) })).toEqual([
        failed("The model gpt-6.3-astra does not take the effort max."),
      ]);
      expect(bench.methods()).toEqual([]);
      expect(await bench.isFree()).toBe(true);
    });

    it("leaves to Codex a model that is not in the list", async () => {
      const bench = await benchCodexDriver({ answers: { "model/list": () => MODELS } });
      const profile = profileWith({ effort: "max" });
      await runToEnd(bench, { model: "gpt-9", profile });
      expect(bench.paramsOf(TURN)).toMatchObject([{ model: "gpt-9", effort: "max" }]);
    });

    it("waits for the models that are being read before it checks the effort", async () => {
      const list = Promise.withResolvers<unknown>();
      const bench = await benchCodexDriver({ answers: { "model/list": () => list.promise } });
      const turn = collectTurn(
        bench.driver,
        codexDriverTurn({ profile: profileWith({ effort: "max" }) }),
      );
      await settle();
      expect(turn.events).toEqual([]);
      list.resolve(MODELS);
      await settle();
      expect(turn.events).toEqual([
        failed("The model gpt-6.3-astra does not take the effort max."),
      ]);
    });

    it.each([
      [
        "cannot be read",
        (): never => {
          throw new Error("no network");
        },
        0,
      ],
      ["do not come", (): Promise<unknown> => new Promise(() => {}), 30_000],
    ])("refuses the effort of a profile when the models %s", async (_, answer, waitMs) => {
      const bench = await benchCodexDriver({ answers: { "model/list": answer } });
      const turn = collectTurn(bench.driver, codexDriverTurn({ profile: profileWith() }));
      await vi.advanceTimersByTimeAsync(waitMs);
      await settle();
      expect(turn.events).toEqual([
        failed(
          "Codex could not read its models, which say whether the effort of the profile applies. Try again in a moment.",
        ),
      ]);
      expect(bench.methods()).toEqual([]);
    });

    it("stops at once while it waits for the models", async () => {
      const bench = await benchCodexDriver({
        answers: { "model/list": () => new Promise(() => {}) },
      });
      const turn = collectTurn(bench.driver, codexDriverTurn({ profile: profileWith() }));
      await settle();
      turn.controller.abort();
      await settle();
      expect(turn.events).toEqual([{ kind: "stopped" }]);
    });

    it("needs no models without a profile, which alone gives an effort", async () => {
      const bench = await benchCodexDriver({
        answers: { "model/list": () => new Promise(() => {}) },
      });
      await runToEnd(bench, {});
      expect(bench.paramsOf(TURN)).toHaveLength(1);
    });

    it("refuses a model of another provider before any request", async () => {
      const bench = await benchCodexDriver();
      expect(await runToEnd(bench, { model: "claude-opus-5-6" })).toEqual([
        failed("The model claude-opus-5-6 is not a model of Codex."),
      ]);
      expect(bench.methods()).toEqual([]);
    });

    it("refuses a setting that Codex cannot apply before any request", async () => {
      const bench = await benchCodexDriver();
      const profile = { ...profileWith(), subagents: [subagentOf({ tools: "Read" })] };
      expect(await runToEnd(bench, { profile })).toEqual([
        failed("Codex agents cannot apply tools of the sub-agent reviewer yet."),
      ]);
      expect(bench.methods()).toEqual([]);
    });
  });

  describe("on the SOUL.md and the skills of the profile", () => {
    const SET_ROOTS = "skills/extraRoots/set";
    const LIST = "skills/list";

    /** A profile whose folder holds these skills, and the path of their SKILL.md. */
    function profileWithSkills(names: string[]): { profile: DriverProfile; paths: string[] } {
      const folder = realpathSync(temporaryHome());
      const paths = names.map((name) => {
        mkdirSync(join(folder, "skills", name), { recursive: true });
        const path = join(folder, "skills", name, "SKILL.md");
        writeFileSync(path, "Do it.");
        return path;
      });
      return { profile: { ...profileWith(), folder }, paths };
    }

    /** The answer that lists these skills as loaded. */
    function loaded(paths: string[]): FakeAnswer {
      return () => ({ data: [{ skills: paths.map((path) => ({ path, enabled: true })) }] });
    }

    /** The requests about the skills and the threads, in order. */
    function setupOf(bench: CodexDriverBench): string[] {
      const methods = bench.codex.requests.map(({ method }) => method);
      return methods.filter((method) => [SET_ROOTS, LIST, START, RESUME].includes(method));
    }

    it("has Codex find the SOUL.md at each start and resumption of a thread", async () => {
      const bench = await benchCodexDriver();
      const file = join(bench.home, ".codex", "AGENTS.md");
      const seen: string[] = [];
      bench.codex.answer(START, () => {
        seen.push(readFileSync(file, "utf8"));
        return { thread: { id: "thread-1" }, model: CODEX_TURN.model };
      });
      bench.codex.answer(RESUME, () => {
        seen.push(readFileSync(file, "utf8"));
        return { thread: { id: "thread-1" }, model: CODEX_TURN.model };
      });
      await runToEnd(bench, { profile: profileWith({}, "You are kind.") });
      await runToEnd(bench, { profile: profileWith({}, "You are brief.") });
      expect(seen).toHaveLength(2);
      expect(seen[0]).toContain("You are kind.");
      expect(seen[1]).toContain("You are brief.");
    });

    it("gives the skills of the profile to Codex before the thread, for each turn", async () => {
      const { profile, paths } = profileWithSkills(["git", "java"]);
      const bench = await benchCodexDriver({ answers: { [LIST]: loaded(paths) } });
      const { folder } = codexDriverTurn();
      expect(await runToEnd(bench, { profile, folder })).toEqual([MODEL_USED, COMPLETED]);
      await runToEnd(bench, { profile, folder });
      expect(setupOf(bench)).toEqual([SET_ROOTS, LIST, START, SET_ROOTS, LIST, RESUME]);
      const requests = bench.codex.requests.filter(({ method }) => method.startsWith("skills/"));
      expect(requests.slice(0, 2).map(({ params }) => params)).toEqual([
        { extraRoots: [join(profile.folder, "skills")] },
        { cwds: [folder], forceReload: true },
      ]);
    });

    it("names the real folder of the skills, by which Codex lists them, for a home behind a link", async () => {
      const { profile, paths } = profileWithSkills(["git"]);
      const link = join(temporaryHome(), "link");
      symlinkSync(profile.folder, link);
      const bench = await benchCodexDriver({ answers: { [LIST]: loaded(paths) } });
      await runToEnd(bench, { profile: { ...profile, folder: link } });
      const roots = bench.codex.requests.find(({ method }) => method === SET_ROOTS);
      expect(roots?.params).toEqual({ extraRoots: [join(profile.folder, "skills")] });
    });

    it("fails, and names them, when Codex did not load some skills", async () => {
      const { profile, paths } = profileWithSkills(["git", "java", "sql"]);
      const bench = await benchCodexDriver({ answers: { [LIST]: loaded(paths.slice(0, 1)) } });
      expect(await runToEnd(bench, { profile })).toEqual([
        failed("Codex did not load a part of the profile: skill java, skill sql."),
      ]);
      expect(bench.methods()).toEqual([]);
      expect(await bench.isFree()).toBe(true);
    });

    it("removes the skills of a former profile, and lists none, when the profile has none", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench, { profile: profileWith() });
      await runToEnd(bench);
      expect(setupOf(bench)).toEqual([SET_ROOTS, START, SET_ROOTS, RESUME]);
      const roots = bench.codex.requests.filter(({ method }) => method === SET_ROOTS);
      expect(roots.map(({ params }) => params)).toEqual([{ extraRoots: [] }, { extraRoots: [] }]);
    });
  });

  describe("on the sub-agents of the profile", () => {
    const UNSUBSCRIBE = "thread/unsubscribe";
    const REVIEWER = subagentOf();

    /** A model of the account, with the efforts that it takes. */
    function listedModel(model: string, efforts: string[]): Record<string, unknown> {
      const supportedReasoningEfforts = efforts.map((effort) => ({ reasoningEffort: effort }));
      return { model, hidden: false, supportedReasoningEfforts };
    }

    /** A profile with these sub-agents. */
    function profileWithSubagents(...subagents: Subagent[]): DriverProfile {
      return { ...profileWith(), subagents };
    }

    /** What the last request of this method sets besides the folder. */
    function settingsOf(bench: CodexDriverBench, method: string): unknown {
      const { projects, ...settings } = bench.paramsOf(method).at(-1)?.["config"] as {
        projects: unknown;
      };
      expect(projects).toBeDefined();
      return settings;
    }

    const OFFERED = {
      "features.multi_agent_v2": {
        enabled: true,
        expose_spawn_agent_model_overrides: false,
      },
      agents: { enabled: true, reviewer: { config_file: "/unused/agents/reviewer.toml" } },
    };

    it("offers them at the start and at the resumption of a thread", async () => {
      const bench = await benchCodexDriver();
      const profile = profileWithSubagents(REVIEWER);
      await runToEnd(bench, { profile });
      expect(settingsOf(bench, START)).toEqual(OFFERED);
      await runToEnd(bench, { profile });
      expect(settingsOf(bench, RESUME)).toEqual(OFFERED);
      expect(bench.methods()).not.toContain(UNSUBSCRIBE);
    });

    it("has Codex load the thread again when they changed, whatever changed in them", async () => {
      const bench = await benchCodexDriver();
      const versions: Subagent[][] = [
        [],
        [REVIEWER],
        [{ ...REVIEWER, description: "Reviews better" }],
        [],
      ];
      for (const subagents of versions) {
        await runToEnd(bench, { profile: profileWithSubagents(...subagents) });
      }
      const opening = bench.methods().filter((method) => method.startsWith("thread/"));
      const again = [UNSUBSCRIBE, RESUME, CLEAN];
      expect(opening).toEqual([START, CLEAN, ...again, ...again, ...again]);
      expect(bench.paramsOf(UNSUBSCRIBE)[0]).toEqual({ threadId: "thread-1" });
      expect(settingsOf(bench, RESUME)).toEqual({});
      // Nothing changed since: the thread stays.
      await runToEnd(bench);
      expect(bench.paramsOf(UNSUBSCRIBE)).toHaveLength(3);
    });

    it("waits until Codex no longer has the thread, then loads it again", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench);
      bench.codex.answer(UNSUBSCRIBE, () => ({ status: "unsubscribed" }));
      const turn = await startTurn(bench, { profile: profileWithSubagents(REVIEWER) });
      expect(bench.methods().at(-1)).toBe(UNSUBSCRIBE);
      bench.codex.notify("thread/closed", { threadId: "another" });
      await settle();
      expect(bench.paramsOf(RESUME)).toEqual([]);
      bench.codex.notify("thread/closed", { threadId: "thread-1" });
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      expect(settingsOf(bench, RESUME)).toEqual(OFFERED);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(turn.events).toEqual([MODEL_USED, COMPLETED]);
    });

    it("fails when Codex keeps the thread, and tries again at the next message", async () => {
      const bench = await benchCodexDriver();
      await runToEnd(bench);
      bench.codex.answer(UNSUBSCRIBE, () => ({ status: "unsubscribed" }));
      const profile = profileWithSubagents(REVIEWER);
      const turn = await startTurn(bench, { profile });
      await vi.advanceTimersByTimeAsync(15_000);
      expect(turn.events).toEqual([
        failed(
          "Codex still has the former sub-agents of this conversation. Try again in a moment.",
        ),
      ]);
      expect(bench.paramsOf(RESUME)).toEqual([]);
      bench.codex.answer(UNSUBSCRIBE, () => ({ status: "notLoaded" }));
      expect(await runToEnd(bench, { profile })).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.paramsOf(UNSUBSCRIBE)).toHaveLength(2);
    });

    it("refuses a limit that Codex would lose, before any request", async () => {
      const bench = await benchCodexDriver();
      const profile = profileWithSubagents(subagentOf({ maxTurns: 3 }));
      expect(await runToEnd(bench, { profile })).toEqual([
        failed("Codex agents cannot apply maxTurns of the sub-agent reviewer yet."),
      ]);
      expect(bench.methods()).toEqual([]);
    });

    it("refuses an effort that the model of a sub-agent does not list, its own or not", async () => {
      const models = {
        data: [listedModel("gpt-6.3-astra", ["high", "max"]), listedModel("gpt-6-sol", ["low"])],
      };
      const bench = await benchCodexDriver({ answers: { "model/list": () => models } });
      const wrong: [Partial<Subagent>, string, string][] = [
        [{ model: "gpt-6-sol" }, "gpt-6-sol", "high"],
        [{ model: "gpt-6-sol", effort: "max" }, "gpt-6-sol", "max"],
        [{ effort: "low" }, "gpt-6.3-astra", "low"],
      ];
      for (const [fields, model, effort] of wrong) {
        const profile = profileWithSubagents(subagentOf(fields));
        expect(await runToEnd(bench, { profile })).toEqual([
          failed(
            `The model ${model} of the sub-agent reviewer does not take the effort ${effort}.`,
          ),
        ]);
      }
      const right = [{ model: "gpt-6-sol", effort: "low" }, { effort: "max" }, { model: "gpt-9" }];
      for (const fields of right as Partial<Subagent>[]) {
        const profile = profileWithSubagents(subagentOf(fields));
        expect((await runToEnd(bench, { profile })).at(-1)).toEqual(COMPLETED);
      }
    });
  });

  describe("on the limit of steps of the profile", () => {
    const USAGE = "thread/tokenUsage/updated";
    const LIMIT = failed(
      "The agent reached the limit of steps of its profile (maxTurns). Send a message to go on.",
    );
    const profile = profileWith({ maxTurns: 2 });

    it("interrupts the turn at the limit, removes its commands, and says it", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench, { profile });
      bench.codex.notify(USAGE, codexUsage(10));
      await settle();
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
      bench.codex.notify(USAGE, codexUsage(20));
      await settle();
      expect(turn.events).toEqual([MODEL_USED, LIMIT]);
      expect(bench.methods().slice(-2)).toEqual([INTERRUPT, CLEAN]);
    });

    it("keeps an answer that took every step", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench, { profile });
      bench.codex.notify(USAGE, codexUsage(10));
      const item = { type: "agentMessage", id: "one", text: "Done" };
      bench.codex.notify(ITEM_END, codexParams({ item }));
      bench.codex.notify(USAGE, codexUsage(20));
      await settle();
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(turn.events.at(-1)).toEqual(COMPLETED);
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
    });

    it("keeps an end that came before the interruption", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench, { profile });
      bench.codex.notify(USAGE, codexUsage(10));
      bench.codex.notify(USAGE, codexUsage(20));
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(turn.events).toEqual([MODEL_USED, COMPLETED]);
    });

    it("says stopped when the user stops the turn meanwhile", async () => {
      const bench = await benchCodexDriver();
      const clean = Promise.withResolvers<unknown>();
      bench.codex.answer(CLEAN, () => clean.promise);
      const turn = await startTurn(bench, { profile });
      bench.codex.notify(USAGE, codexUsage(10));
      bench.codex.notify(USAGE, codexUsage(20));
      await settle();
      turn.controller.abort();
      clean.resolve({});
      await settle();
      expect(turn.events).toEqual([MODEL_USED, STOPPED]);
    });
  });

  describe("on a stop", () => {
    it("interrupts, cleans, closes the open tools, then says stopped and gives the pass back", async () => {
      const bench = await benchCodexDriver();
      const clean = Promise.withResolvers<unknown>();
      bench.codex.answer(CLEAN, () => clean.promise);
      const turn = await startTurn(bench);
      const item = { type: "commandExecution", id: "tool", command: "sleep 60" };
      bench.codex.notify("item/started", codexParams({ item }));
      await settle();
      turn.controller.abort();
      await settle();
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN]);
      expect(bench.paramsOf(INTERRUPT)).toEqual([{ threadId: "thread-1", turnId: "turn-1" }]);
      expect(turn.events).toHaveLength(2);
      clean.resolve({});
      await settle();
      expect(turn.events.slice(2)).toEqual([
        { kind: "tool_finished", toolUseId: "tool", isError: true },
        STOPPED,
      ]);
      expect(turn.isOver()).toBe(true);
      expect(await bench.isFree()).toBe(true);
    });

    it("waits for a renewal before it interrupts, and gives what comes meanwhile", async () => {
      const bench = await benchCodexDriver({ lifeMs: 40 * MINUTE_MS });
      const renewal = Promise.withResolvers<unknown>();
      const turn = await startTurn(bench);
      bench.codex.answer("account/read", () => renewal.promise);
      vi.setSystemTime(Date.now() + 36 * MINUTE_MS);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(bench.renewalCount()).toBe(1);
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
      bench.codex.notify(DELTA, codexDelta("one", "Going on."));
      await settle();
      expect(turn.events.at(-1)).toEqual({ kind: "text_delta", text: "Going on." });
      renewal.resolve(CHATGPT_ACCOUNT);
      await settle();
      expect(bench.paramsOf(INTERRUPT)).toHaveLength(1);
      expect(turn.events.at(-1)).toEqual(STOPPED);
    });

    it("interrupts nothing when the turn completes during that wait", async () => {
      const bench = await benchCodexDriver({ lifeMs: 40 * MINUTE_MS });
      const renewal = Promise.withResolvers<unknown>();
      const turn = await startTurn(bench);
      bench.codex.answer("account/read", () => renewal.promise);
      vi.setSystemTime(Date.now() + 36 * MINUTE_MS);
      turn.controller.abort();
      await settle();
      bench.codex.notify(END, codexEnd("completed"));
      renewal.resolve(CHATGPT_ACCOUNT);
      await settle();
      expect(turn.events.at(-1)).toEqual(COMPLETED);
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
    });

    it("interrupts once the turn has started when Codex had not answered the start", async () => {
      const bench = await benchCodexDriver();
      const start = Promise.withResolvers<unknown>();
      bench.codex.answer(TURN, () => start.promise);
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
      start.resolve({ turn: { id: "turn-7" } });
      await settle();
      // Codex would refuse it: the turn has an id, but has not started.
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      expect(bench.paramsOf(INTERRUPT)).toEqual([{ threadId: "thread-1", turnId: "turn-7" }]);
      expect(turn.events.at(-1)).toEqual(STOPPED);
    });

    it("waits for the start of a turn that Codex has only answered", async () => {
      const bench = await benchCodexDriver();
      bench.codex.holdTurnStarts();
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(bench.methods()).toEqual([START, TURN]);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await settle();
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN]);
      expect(turn.events).toEqual([MODEL_USED, STOPPED]);
    });

    it("counts in the same 6 s the wait for the start and the interruption", async () => {
      const bench = await benchCodexDriver();
      bench.codex.holdTurnStarts();
      bench.codex.answer(INTERRUPT, () => ({}));
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(4_000);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await vi.advanceTimersByTimeAsync(1_999);
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT]);
      await vi.advanceTimersByTimeAsync(1);
      expect(turn.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
    });

    it("interrupts a turn that starts after these 6 s, before the next one", async () => {
      const bench = await benchCodexDriver();
      bench.codex.holdTurnStarts();
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(bench.methods()).toEqual([START, TURN, CLEAN]);
      expect(turn.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
      await startTurn(bench);
      await vi.advanceTimersByTimeAsync(20_000);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await settle();
      expect(bench.methods().slice(3)).toEqual([INTERRUPT, CLEAN, RESUME, TURN]);
    });

    it("does not wait for the start of a turn that ends without it", async () => {
      const bench = await benchCodexDriver();
      bench.codex.holdTurnStarts();
      const turn = await startTurn(bench);
      turn.controller.abort();
      await settle();
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(turn.events).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.methods()).toEqual([START, TURN, CLEAN]);
    });

    it("looks at the login only once the turn has started, right before it interrupts", async () => {
      const bench = await benchCodexDriver({ lifeMs: 40 * MINUTE_MS });
      const renewal = Promise.withResolvers<unknown>();
      bench.codex.holdTurnStarts();
      const turn = await startTurn(bench);
      bench.codex.answer("account/read", () => renewal.promise);
      vi.setSystemTime(Date.now() + 36 * MINUTE_MS);
      turn.controller.abort();
      await settle();
      expect(bench.renewalCount()).toBe(0);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await settle();
      expect(bench.renewalCount()).toBe(1);
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
      renewal.resolve(CHATGPT_ACCOUNT);
      await settle();
      expect(turn.events.at(-1)).toEqual(STOPPED);
    });

    it.each([
      ["refuses", refusal("secret words"), '"error":"CodexRequestError","code":-32600'],
      ["does not answer", noAnswer, '"error":"Error"'],
    ])(
      "interrupts once more a turn when Codex %s, and logs it without its words",
      async (_how, answer, logged) => {
        const bench = await benchCodexDriver();
        bench.codex.answer(INTERRUPT, answer);
        const turn = await startTurn(bench);
        turn.controller.abort();
        await vi.advanceTimersByTimeAsync(3_600_000);
        // Twice, not in a loop.
        expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN, INTERRUPT, CLEAN]);
        expect(turn.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
        const lines = bench.lines().filter((line) => line.includes("was not interrupted"));
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain(logged);
        expect(bench.lines().join("")).not.toContain("secret words");
      },
    );

    it("frees the conversation when the second interruption works", async () => {
      const bench = await benchCodexDriver();
      let count = 0;
      bench.codex.answer(INTERRUPT, () => {
        count += 1;
        if (count === 1) {
          throw new CodexRequestError("", -32_600, "not now");
        }
        bench.codex.notify(END, codexEnd("interrupted"));
        return {};
      });
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(turn.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
      await startTurn(bench);
      expect(bench.methods().slice(2)).toEqual([INTERRUPT, CLEAN, INTERRUPT, CLEAN, RESUME, TURN]);
    });

    it("starts no turn when it comes before, whatever the driver waits for", async () => {
      const bench = await benchCodexDriver();
      const thread = Promise.withResolvers<unknown>();
      bench.codex.answer(START, () => thread.promise);
      const turn = await startTurn(bench);
      turn.controller.abort();
      thread.resolve({ thread: { id: "thread-1" }, model: CODEX_TURN.model });
      await settle();
      expect(turn.events).toEqual([STOPPED]);
      expect(bench.methods()).toEqual([START]);
      expect(await bench.isFree()).toBe(true);
    });

    it("stops a turn that is held by the session at once", async () => {
      const bench = await benchCodexDriver({ answers: { "account/read": noAnswer } });
      const turn = await startTurn(bench);
      expect(turn.events).toEqual([]);
      turn.controller.abort();
      await settle();
      expect(turn.events).toEqual([STOPPED]);
      expect(bench.methods()).toEqual([]);
    });

    it("runs nothing when it was asked before the turn", async () => {
      const bench = await benchCodexDriver();
      const controller = new AbortController();
      controller.abort();
      const events: AgentEvent[] = [];
      for await (const event of bench.driver.runTurn(codexDriverTurn(), controller.signal)) {
        events.push(event);
      }
      expect(events).toEqual([STOPPED]);
      expect(bench.methods()).toEqual([]);
    });

    it("cleans, and says that a command may run, when Codex does not end the turn in 6 s", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, () => ({}));
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(5_999);
      expect(bench.paramsOf(CLEAN)).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(bench.paramsOf(CLEAN)).toHaveLength(1);
      expect(turn.events.at(-1)).toEqual(MAY_STILL_RUN);
      expect(turn.isOver()).toBe(true);
    });

    it.each([
      ["refuses", refusal("not allowed")],
      ["does not answer", noAnswer],
    ])("fails when Codex %s to clean, after a stop or a normal end", async (_how, answer) => {
      const bench = await benchCodexDriver();
      bench.codex.answer(CLEAN, answer);
      const stopped = await startTurn(bench);
      stopped.controller.abort();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(stopped.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
      const ended = await startTurn(bench);
      bench.codex.notify(END, codexEnd("completed"));
      await vi.advanceTimersByTimeAsync(3_000);
      expect(ended.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
      expect(await bench.isFree()).toBe(true);
    });

    it("tells the user that a command may run before the runner gives up a Codex that hangs", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, () => ({}));
      bench.codex.answer(CLEAN, noAnswer);
      const { runner, eventsOf } = createRunner({ driver: bench.driver, model: CODEX_TURN.model });
      runner.start(FIRST);
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      runner.stop(FIRST.turnId);
      await vi.advanceTimersByTimeAsync(8_999);
      expect(eventsOf(FIRST)).toEqual([MODEL_USED]);
      await vi.advanceTimersByTimeAsync(1);
      expect(eventsOf(FIRST)).toEqual([MODEL_USED, MAY_STILL_RUN]);
    });

    it("goes to its end alone when nobody reads the turn any more", async () => {
      const bench = await benchCodexDriver();
      const { signal } = new AbortController();
      const events: AgentEvent[] = [];
      /** Reads the first event only. */
      async function readOne(): Promise<void> {
        for await (const event of bench.driver.runTurn(codexDriverTurn(), signal)) {
          events.push(event);
          break;
        }
      }
      const reading = readOne();
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      await reading;
      expect(events).toEqual([MODEL_USED]);
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN]);
      expect(await bench.isFree()).toBe(true);
    });
  });

  describe("on a former turn that has not ended", () => {
    it("waits for it 60 s at most, then says so; another conversation does not wait", async () => {
      const bench = await benchCodexDriver();
      const first = await startTurn(bench);
      const second = await startTurn(bench);
      await vi.advanceTimersByTimeAsync(59_000);
      const third = await startTurn(bench);
      await startTurn(bench, { conversationId: OTHER.conversationId });
      expect(bench.paramsOf(TURN).map(({ threadId }) => threadId)).toEqual([
        "thread-1",
        "thread-2",
      ]);
      expect(second.events).toEqual([]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(second.events).toEqual([FORMER_TURN]);
      // The third one waits for the first too, although the second is over.
      expect(third.events).toEqual([]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(first.events.at(-1)).toEqual(COMPLETED);
      expect(bench.paramsOf(TURN)).toHaveLength(3);
      expect(bench.paramsOf(RESUME)).toMatchObject([{ threadId: "thread-1" }]);
    });

    it("waits for a turn that Codex did not end in time, then cleans again before the next", async () => {
      const { bench, listenerCount } = await benchWithListeners();
      bench.codex.answer(INTERRUPT, () => ({}));
      const first = await startTurn(bench);
      first.controller.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(first.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
      expect(first.isOver()).toBe(true);
      const second = await startTurn(bench);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(second.events).toEqual([]);
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN]);
      // The end of another turn is not the one that is waited for.
      bench.codex.notify(END, { ...codexEnd("completed"), threadId: "other" });
      await settle();
      expect(bench.paramsOf(TURN)).toHaveLength(1);
      bench.codex.notify(END, codexEnd("interrupted"));
      await settle();
      expect(bench.methods().slice(4)).toEqual([CLEAN, RESUME, TURN]);
      expect(first.events).toEqual([MODEL_USED, MAY_STILL_RUN]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(second.events).toEqual([MODEL_USED, COMPLETED]);
      expect(listenerCount()).toBe(0);
    });

    it("refuses the next message after 60 s while Codex still runs a turn", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, () => ({}));
      const first = await startTurn(bench);
      first.controller.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      const second = await startTurn(bench);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(second.events).toEqual([FORMER_TURN]);
      expect(bench.paramsOf(TURN)).toHaveLength(1);
    });

    it("logs once that a turn blocks its conversation, and again only for another one", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, () => ({}));
      /** The warnings so far. */
      const warnings = (): string[] =>
        bench.lines().filter((line) => line.includes("a former turn of codex has not ended"));
      const first = await startTurn(bench);
      first.controller.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(warnings()).toEqual([]);
      await startTurn(bench);
      await startTurn(bench);
      await vi.advanceTimersByTimeAsync(60_000);
      await startTurn(bench);
      expect(warnings()).toHaveLength(1);
      expect(warnings()[0]).toContain('"level":"warn"');
      expect(warnings()[0]).toContain(FIRST.conversationId);
      // The last message runs once the first turn has ended, and may block the next one in turn.
      bench.codex.notify(END, codexEnd("interrupted"));
      await settle();
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      const other = await startTurn(bench);
      expect(warnings()).toHaveLength(1);
      other.controller.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      await startTurn(bench);
      expect(warnings()).toHaveLength(2);
    });

    it.each(["turn/started", "answer"])(
      "interrupts a turn that starts after the 30 s, first known by its %s",
      async (sign) => {
        const { bench, listenerCount } = await benchWithListeners();
        const start = Promise.withResolvers<unknown>();
        bench.codex.answer(TURN, () => start.promise);
        const first = await startTurn(bench);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(first.events).toEqual([START_UNANSWERED]);
        expect(first.isOver()).toBe(true);
        const second = await startTurn(bench);
        const turn = { id: "turn-9" };
        bench.codex.notify("turn/started", { threadId: "other", turn });
        await settle();
        expect(bench.methods()).toEqual([START, TURN]);
        bench.codex.answer(TURN, () => ({ turn: { id: CODEX_TURN.turnId } }));
        if (sign === "answer") {
          bench.codex.holdTurnStarts();
          start.resolve({ turn });
          await vi.advanceTimersByTimeAsync(20_000);
          expect(bench.methods()).toEqual([START, TURN]);
        }
        bench.codex.notify("turn/started", { threadId: "thread-1", turn });
        await settle();
        expect(bench.paramsOf(INTERRUPT)).toEqual([{ threadId: "thread-1", turnId: "turn-9" }]);
        expect(bench.methods().slice(2)).toEqual([INTERRUPT, CLEAN, RESUME, TURN]);
        expect(first.events).toEqual([START_UNANSWERED]);
        bench.codex.notify(END, codexEnd("completed"));
        await settle();
        expect(second.events).toEqual([MODEL_USED, COMPLETED]);
        expect(listenerCount()).toBe(0);
      },
    );

    it("cleans a late turn that Codex does not end, and waits for its end all the same", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(TURN, noAnswer);
      bench.codex.answer(INTERRUPT, () => ({}));
      await startTurn(bench);
      await vi.advanceTimersByTimeAsync(30_000);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await vi.advanceTimersByTimeAsync(6_000);
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN]);
      await startTurn(bench);
      expect(bench.paramsOf(RESUME)).toEqual([]);
      bench.codex.notify(END, codexEnd("interrupted"));
      await settle();
      expect(bench.methods().slice(4)).toEqual([CLEAN, RESUME, TURN]);
    });

    it("frees the conversation when Codex refuses the turn after the 30 s", async () => {
      const { bench, listenerCount } = await benchWithListeners();
      const start = Promise.withResolvers<unknown>();
      bench.codex.answer(TURN, () => start.promise);
      await startTurn(bench);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(listenerCount()).toBe(1);
      start.reject(new CodexRequestError("", -32_600, "too late"));
      await settle();
      expect(listenerCount()).toBe(0);
      expect(bench.methods()).toEqual([START, TURN]);
    });

    it("says that a command may run when the start has no answer, also after a stop", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(TURN, noAnswer);
      const turn = await startTurn(bench);
      turn.controller.abort();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(turn.events).toEqual([MAY_STILL_RUN]);
    });

    it("waits for the turn whose start has an answer that cannot be read", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(TURN, () => ({ turn: "secret" }));
      const first = await startTurn(bench);
      expect(first.events).toEqual([
        failed(
          "Codex gave an answer to turn/start that cannot be read. A command of this turn may still run in the agent.",
        ),
      ]);
      await startTurn(bench);
      expect(bench.paramsOf(TURN)).toHaveLength(1);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await settle();
      expect(bench.methods().slice(2)).toEqual([INTERRUPT, CLEAN, RESUME, TURN]);
    });

    it.each([
      ["did not end", INTERRUPT, 6_000],
      ["did not say that it started", TURN, 30_000],
    ])(
      "gives the pass back for a turn that Codex %s, and frees the conversation with Codex",
      async (_what, method, delayMs) => {
        const { bench, listenerCount } = await benchWithListeners();
        bench.codex.answer(method, noAnswer);
        const first = await startTurn(bench);
        first.controller.abort();
        await vi.advanceTimersByTimeAsync(delayMs);
        expect(first.isOver()).toBe(true);
        const second = await startTurn(bench, { hasHistory: true });
        expect(bench.paramsOf(TURN)).toHaveLength(1);
        expect(listenerCount()).toBe(1);
        bench.codex.answer(TURN, () => ({ turn: { id: CODEX_TURN.turnId } }));
        // A new login restarts Codex.
        expect(await bench.isFree()).toBe(true);
        expect(bench.paramsOf(TURN)).toHaveLength(2);
        bench.codex.notify(END, codexEnd("completed"));
        await settle();
        expect(second.events).toEqual([MODEL_USED, COMPLETED]);
        expect(listenerCount()).toBe(0);
      },
    );

    it("ends alone the turn that the runner gave up, and nothing of it is sent", async () => {
      const bench = await benchCodexDriver({ lifeMs: 40 * MINUTE_MS });
      const renewal = Promise.withResolvers<unknown>();
      const { runner, eventsOf } = createRunner({ driver: bench.driver, model: CODEX_TURN.model });
      runner.start(FIRST);
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      bench.codex.answer("account/read", () => renewal.promise);
      vi.setSystemTime(Date.now() + 36 * MINUTE_MS);
      runner.stop(FIRST.turnId);
      runner.start(SECOND);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(eventsOf(FIRST)).toEqual([MODEL_USED, STOPPED]);
      bench.codex.notify(DELTA, codexDelta("one", "Late"));
      bench.codex.notify(DELTA, codexDelta("one", " and later"));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(bench.methods()).toEqual([START, TURN]);
      expect(eventsOf(SECOND)).toEqual([]);
      renewal.resolve(CHATGPT_ACCOUNT);
      await settle();
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN, RESUME, TURN]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(eventsOf(FIRST)).toEqual([MODEL_USED, STOPPED]);
      expect(eventsOf(SECOND)).toEqual([MODEL_USED, COMPLETED]);
      runner.start(THIRD);
      await settle();
      expect(bench.paramsOf(TURN)).toHaveLength(3);
    });
  });

  describe("on a failure", () => {
    it("says what to do when ChatGPT refuses the login, and asks for the account again", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      const checkCount = bench.codex.requests.filter(({ method }) => method === "account/read");
      const error = { message: "log in again", codexErrorInfo: "unauthorized" };
      bench.codex.notify(END, codexEnd("failed", error));
      await settle();
      const message =
        'ChatGPT refused the login of this agent: run "codex login --device-auth" in it.';
      expect(turn.events.at(-1)).toEqual(failed(message));
      const checks = bench.codex.requests.filter(({ method }) => method === "account/read");
      expect(checks).toHaveLength(checkCount.length + 1);
    });

    it("gives the words of Codex for any other failure, or for a refused start", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      bench.codex.notify(END, codexEnd("failed", { message: "limit reached" }));
      await settle();
      expect(turn.events.at(-1)).toEqual(failed("limit reached"));
      bench.codex.answer(TURN, refusal("unknown model"));
      expect(await runToEnd(bench)).toEqual([failed("unknown model")]);
      expect(await bench.isFree()).toBe(true);
    });

    it.each([
      [
        { message: "log in again", codexErrorInfo: "unauthorized" },
        'ChatGPT refused the login of this agent: run "codex login --device-auth" in it.',
      ],
      [{ message: "limit reached" }, "limit reached."],
      [{ message: "" }, ""],
    ])("gives the reason %o first when the commands cannot be removed", async (error, reason) => {
      const bench = await benchCodexDriver();
      bench.codex.answer(CLEAN, refusal("not allowed"));
      const turn = await startTurn(bench);
      bench.codex.notify(END, codexEnd("failed", error));
      await settle();
      const message = `${reason} A command of this turn may still run in the agent.`.trim();
      expect(turn.events.at(-1)).toEqual(failed(message));
    });

    it("cuts a long reason rather than what follows it", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(CLEAN, refusal("not allowed"));
      const turn = await startTurn(bench);
      const message = "a".repeat(FAILURE_MESSAGE_MAX_LENGTH);
      bench.codex.notify(END, codexEnd("failed", { message }));
      await settle();
      const final = turn.events.at(-1) as { message: string };
      expect(final.message.length).toBeLessThanOrEqual(FAILURE_MESSAGE_MAX_LENGTH);
      expect(final.message).toMatch(/^a+.*\. A command of this turn may still run in the agent\.$/);
    });

    it("says stopped for a failure that comes after a stop", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, () => {
        bench.codex.notify(END, codexEnd("failed", { message: "aborted" }));
        return {};
      });
      const turn = await startTurn(bench);
      turn.controller.abort();
      await settle();
      expect(turn.events.at(-1)).toEqual(STOPPED);
    });

    it("masks the token for the core, in a command and in its output", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      const item = { type: "commandExecution", id: "tool", command: `echo ${CORE_TOKEN}` };
      const completed = { ...item, status: "completed", aggregatedOutput: CORE_TOKEN, exitCode: 0 };
      bench.codex.notify("item/started", codexParams({ item }));
      bench.codex.notify(ITEM_END, codexParams({ item: completed }));
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      const [finished] = turn.events.filter((event) => event.kind === "tool_finished");
      expect(finished?.details?.output?.start).toBe("<token>");
      expect(leaksOf(JSON.stringify(turn.events), [CORE_TOKEN])).toEqual([]);
    });

    it("masks a token of the login in the text, a tool and a refusal", async () => {
      const bench = await benchCodexDriver();
      const { accessToken, file } = bench.writeLogin("masked");
      await vi.advanceTimersByTimeAsync(31_000);
      const turn = await startTurn(bench);
      const item = { type: "commandExecution", id: "tool", command: `echo ${accessToken}` };
      bench.codex.notify(DELTA, codexDelta("one", `It is ${accessToken.slice(0, 60)}`));
      bench.codex.notify(DELTA, codexDelta("one", `${accessToken.slice(60)}.`));
      bench.codex.notify("item/started", codexParams({ item }));
      bench.codex.notify(END, codexEnd("failed", { message: `no: ${accessToken}` }));
      await settle();
      bench.codex.answer(RESUME, refusal(`refused ${file}`));
      const given = JSON.stringify([...turn.events, ...(await runToEnd(bench))]);
      const text = turn.events.map((event) => (event.kind === "text_delta" ? event.text : ""));
      expect(text.join("")).toBe("It is <token>.");
      expect(given).toContain("echo <token>");
      expect(given).toContain("no: <token>");
      expect(given).toContain("refused ");
      expect(leaksOf(given, bench.session.tokens())).toEqual([]);
    });

    it("fails when Codex does not answer a request in time", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(START, noAnswer);
      const turn = await startTurn(bench);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(turn.events).toEqual([failed("codex did not answer thread/start in 30000 ms")]);
      expect(await bench.isFree()).toBe(true);
    });

    it("follows a turn that started although its request got no answer", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(TURN, noAnswer);
      const turn = await startTurn(bench);
      bench.codex.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(turn.events).toEqual([MODEL_USED]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(turn.events).toEqual([MODEL_USED, COMPLETED]);
    });
  });

  describe("on a lost network", () => {
    /** Sends an error after which Codex tries again. */
    function retry(bench: CodexDriverBench): void {
      bench.codex.notify("error", codexError(true));
    }

    it("interrupts and fails 120 s after the first error, though another comes every 10 s", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      for (let count = 0; count < 12; count += 1) {
        retry(bench);
        await vi.advanceTimersByTimeAsync(count === 11 ? 9_999 : 10_000);
      }
      expect(bench.paramsOf(INTERRUPT)).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(bench.methods()).toEqual([START, TURN, INTERRUPT, CLEAN]);
      expect(turn.events).toEqual([MODEL_USED, NETWORK_LOST]);
    });

    it("goes on after any other event of the turn, and counts again from the next error", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      retry(bench);
      await vi.advanceTimersByTimeAsync(119_000);
      bench.codex.notify("thread/tokenUsage/updated", codexParams());
      await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
      retry(bench);
      await vi.advanceTimersByTimeAsync(119_000);
      expect(turn.events).toEqual([MODEL_USED]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(turn.events.at(-1)).toEqual(NETWORK_LOST);
    });

    it("never takes silence for a lost network, nor an event of another turn for a sign of life", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
      expect(turn.events).toEqual([MODEL_USED]);
      retry(bench);
      await vi.advanceTimersByTimeAsync(60_000);
      bench.codex.notify(DELTA, { ...codexDelta("one", "Other"), threadId: "other" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(turn.events.at(-1)).toEqual(NETWORK_LOST);
    });

    it("also says that a command may run when Codex does not end the turn", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, () => ({}));
      const turn = await startTurn(bench);
      retry(bench);
      await vi.advanceTimersByTimeAsync(126_000);
      expect(turn.events.at(-1)).toEqual(
        failed("Codex lost the network. A command of this turn may still run in the agent."),
      );
    });

    it("says stopped when the user stopped the turn meanwhile", async () => {
      const bench = await benchCodexDriver();
      const turn = await startTurn(bench);
      retry(bench);
      await vi.advanceTimersByTimeAsync(60_000);
      turn.controller.abort();
      await settle();
      expect(turn.events.at(-1)).toEqual(STOPPED);
    });
  });

  describe("on the end of Codex", () => {
    it("fails every turn in progress, once, and the next one works", async () => {
      const bench = await benchCodexDriver();
      const first = await startTurn(bench);
      const other = await startTurn(bench, { conversationId: OTHER.conversationId });
      bench.codex.end();
      await settle();
      expect(first.events).toEqual([MODEL_USED, CODEX_STOPPED]);
      expect(other.events).toEqual([MODEL_USED, CODEX_STOPPED]);
      expect(bench.methods()).not.toContain(CLEAN);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await runToEnd(bench, { hasHistory: true })).toEqual([MODEL_USED, COMPLETED]);
      expect(bench.paramsOf(RESUME)).toMatchObject([{ threadId: "thread-1" }]);
    });

    it.each([
      ["completed", null, COMPLETED],
      ["interrupted", null, STOPPED],
      ["failed", { message: "limit reached" }, failed("limit reached")],
    ])("leaves %s a turn that Codex ended before", async (status, error, final) => {
      const bench = await benchCodexDriver();
      bench.codex.answer(CLEAN, noAnswer);
      const turn = await startTurn(bench);
      bench.codex.notify(END, codexEnd(status, error));
      await settle();
      bench.codex.end();
      await settle();
      expect(turn.events).toEqual([MODEL_USED, final]);
    });

    it.each([START, TURN])("fails once when it comes during %s", async (method) => {
      const bench = await benchCodexDriver();
      bench.codex.answer(method, noAnswer);
      const turn = await startTurn(bench);
      bench.codex.end();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(turn.events.filter((event) => event.kind !== "model_used")).toEqual([CODEX_STOPPED]);
      expect(turn.isOver()).toBe(true);
    });

    it("fails the same when the end is known a little after the refusal of the request", async () => {
      const bench = await benchCodexDriver({
        wrapStart: (startCodex) => async (home) => {
          const codex = await startCodex(home);
          const ended = codex.ended.then(
            () => new Promise<void>((resolve) => setTimeout(resolve, 500)),
          );
          return { ...codex, ended };
        },
      });
      bench.codex.answer(START, noAnswer);
      const turn = await startTurn(bench);
      bench.codex.end();
      await vi.advanceTimersByTimeAsync(500);
      expect(turn.events).toEqual([CODEX_STOPPED]);
    });

    it("says stopped when it comes after a stop", async () => {
      const bench = await benchCodexDriver();
      bench.codex.answer(INTERRUPT, noAnswer);
      const turn = await startTurn(bench);
      turn.controller.abort();
      await settle();
      bench.codex.end();
      await settle();
      expect(turn.events.at(-1)).toEqual(STOPPED);
    });
  });

  describe("on a question", () => {
    /** A turn of the real runner that Codex runs, whose questions wait 30 s unless said otherwise. */
    async function runnerTurn(questionTimeout: 0 | 30 = 30): Promise<{
      bench: CodexDriverBench;
      events: () => AgentEvent[];
      reply: (text: string) => void;
      stop: () => void;
    }> {
      const bench = await benchCodexDriver();
      const { model } = CODEX_TURN;
      const { runner, eventsOf } = createRunner({ driver: bench.driver, model, questionTimeout });
      runner.start(FIRST);
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      return {
        bench,
        // Without the model, which comes first in every turn.
        events: () => eventsOf(FIRST).slice(1),
        reply: (text) => {
          runner.answer({
            type: "question_answer",
            turnId: FIRST.turnId,
            questionId: lastQuestionId(eventsOf(FIRST)),
            reply: { kind: "message", text },
          });
        },
        stop: () => {
          runner.stop(FIRST.turnId);
        },
      };
    }

    /** What Codex is asked to give this text to the turn. */
    function steer(text: string): Record<string, unknown> {
      const { threadId, turnId } = CODEX_TURN;
      const input = [{ type: "text", text, text_elements: [] }];
      return { threadId, input, expectedTurnId: turnId };
    }

    /** The end of a question. */
    function closed(outcome: string): Record<string, unknown> {
      return { kind: "question_closed", outcome };
    }

    it("shows its card between the texts around it, and what comes while it is open", async () => {
      const { bench, events, reply } = await runnerTurn();
      const command = { type: "commandExecution", id: "tool", command: "ls", status: "completed" };
      bench.codex.notify(DELTA, codexDelta("one", "Before."));
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      bench.codex.notify(DELTA, codexDelta("two", "After."));
      bench.codex.notify("item/started", codexParams({ item: command }));
      bench.codex.notify(ITEM_END, codexParams({ item: command }));
      await settle();
      expect(events()).toMatchObject([
        { text: "Before." },
        { kind: "question_asked", questions: [{ question: "Which one?" }], timeoutSeconds: 30 },
        { text: "\n\nAfter." },
        { kind: "tool_started" },
        { kind: "tool_finished" },
      ]);
      expect(bench.paramsOf(STEER)).toEqual([]);
      reply(" Green,\nplease ");
      await settle();
      expect(bench.paramsOf(STEER)).toEqual([steer(" Green,\nplease ")]);
      expect(events().slice(5)).toMatchObject([closed("answered")]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(events().slice(6)).toEqual([COMPLETED]);
    });

    it.each([
      ["refuses the reply", refusal("no active turn to steer"), 0],
      ["does not answer in 30 s", noAnswer, 30_000],
    ])("cancels it when Codex %s, and the turn goes on", async (_how, answer, delayMs) => {
      const logs = spyOnLogs();
      const { bench, events, reply } = await runnerTurn();
      bench.codex.answer(STEER, answer);
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await settle();
      reply("private words");
      await vi.advanceTimersByTimeAsync(Math.max(0, delayMs - 1));
      expect(events()).toHaveLength(delayMs === 0 ? 2 : 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(events().slice(1)).toMatchObject([closed("cancelled")]);
      expect(bench.paramsOf(STEER)).toEqual([
        steer("private words"),
        steer(`Which one?\n${DEFAULT_ANSWER}`),
      ]);
      bench.codex.notify(DELTA, codexDelta("one", "Red."));
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(events().slice(2)).toMatchObject([{ text: "\n\nRed." }, COMPLETED]);
      expect(logs().join()).not.toContain("private");
    });

    it("cancels it before the final event when the turn ends first, even during a long clean", async () => {
      const { bench, events, reply } = await runnerTurn();
      const clean = Promise.withResolvers<unknown>();
      bench.codex.answer(CLEAN, () => clean.promise);
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await settle();
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(events().slice(1)).toMatchObject([closed("cancelled")]);
      reply("Too late");
      clean.resolve({});
      await settle();
      expect(events().slice(2)).toEqual([COMPLETED]);
      expect(bench.paramsOf(STEER)).toEqual([]);
    });

    it.each([
      ["just before", 0],
      ["just after", 10],
    ])(
      "says answered when the end of the turn comes %s the consent of Codex",
      async (_when, steps) => {
        const { bench, events, reply } = await runnerTurn();
        /** Ends the turn a few microtasks after the answer is asked. */
        async function endSoon(): Promise<void> {
          for (let step = 0; step < steps; step += 1) {
            await Promise.resolve();
          }
          bench.codex.notify(END, codexEnd("completed"));
        }
        bench.codex.answer(STEER, () => {
          void endSoon();
          return {};
        });
        bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
        await settle();
        reply("Green");
        await settle();
        expect(events().slice(1)).toMatchObject([closed("answered"), COMPLETED]);
      },
    );

    it("holds the final event until Codex says, within 3 s, whether it took the last reply", async () => {
      for (const isAccepted of [true, false]) {
        const { bench, events, reply } = await runnerTurn();
        const verdict = Promise.withResolvers<unknown>();
        bench.codex.answer(STEER, () => verdict.promise);
        bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
        await settle();
        reply("Green");
        await settle();
        bench.codex.notify(END, codexEnd("completed"));
        await vi.advanceTimersByTimeAsync(2_999);
        expect(events()).toHaveLength(1);
        if (isAccepted) {
          verdict.resolve({});
        }
        await vi.advanceTimersByTimeAsync(1);
        const outcome = isAccepted ? "answered" : "cancelled";
        expect(events().slice(1)).toMatchObject([closed(outcome), COMPLETED]);
      }
    });

    it("cancels it once when the turn is stopped, even while Codex is given the reply", async () => {
      const { bench, events, reply, stop } = await runnerTurn();
      const verdict = Promise.withResolvers<unknown>();
      bench.codex.answer(STEER, () => verdict.promise);
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await settle();
      reply("Green");
      await settle();
      stop();
      verdict.resolve({});
      await settle();
      expect(events().slice(1)).toMatchObject([closed("cancelled"), STOPPED]);
    });

    it("cancels it before the failure when Codex ends", async () => {
      const { bench, events, reply } = await runnerTurn();
      bench.codex.answer(STEER, noAnswer);
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await settle();
      reply("Green");
      await settle();
      bench.codex.end();
      await settle();
      expect(events().slice(1)).toMatchObject([closed("cancelled"), CODEX_STOPPED]);
    });

    it("cancels it when the driver closes, which does not wait for Codex", async () => {
      const { bench, events, reply } = await runnerTurn();
      bench.codex.answer(STEER, noAnswer);
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await settle();
      reply("Green");
      await settle();
      void bench.driver.close();
      await settle();
      expect(events().slice(1)).toMatchObject([closed("cancelled"), STOPPED]);
    });

    it("tells Codex to decide at the end of the wait, whose refusal changes nothing", async () => {
      const { bench, events } = await runnerTurn();
      bench.codex.answer(STEER, refusal("not now"));
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await vi.advanceTimersByTimeAsync(29_999);
      expect(events()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(events().slice(1)).toMatchObject([closed("timed_out")]);
      expect(bench.paramsOf(STEER)).toEqual([steer(`Which one?\n${DEFAULT_ANSWER}`)]);
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(events().slice(2)).toEqual([COMPLETED]);
    });

    it("masks a token in its card, and gives the choice to Codex as it wrote it", async () => {
      const { bench, events } = await runnerTurn();
      const token = bench.session.tokens()[0] ?? "";
      expect(token).not.toBe("");
      bench.codex.notify(ITEM_END, codexQuestion("ask", `Use ${token}?`, [token, "No"]));
      await settle();
      expect(leaksOf(JSON.stringify(events()), [token])).toEqual([]);
      expect(events()).toMatchObject([
        { questions: [{ question: "Use <token>?", options: [{ label: "<token>" }, {}] }] },
      ]);
    });

    it("gives the text of a second question at once, and its card when the first closes", async () => {
      const { bench, events, reply } = await runnerTurn();
      bench.codex.notify(ITEM_END, codexQuestion("ask", "First?", null));
      bench.codex.notify(ITEM_END, codexQuestion("again", "Second?", null));
      bench.codex.notify(DELTA, codexDelta("two", "After."));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(events()).toMatchObject([
        { kind: "question_asked", questions: [{ question: "First?" }] },
        { text: "\n\nSecond?" },
        { text: "\n\nAfter." },
      ]);
      reply("One");
      await settle();
      expect(events().slice(3)).toMatchObject([
        closed("answered"),
        { kind: "question_asked", questions: [{ question: "Second?" }] },
      ]);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(events()).toHaveLength(5);
      reply("Two");
      await settle();
      expect(events().slice(5)).toMatchObject([closed("answered")]);
      expect(bench.paramsOf(STEER)).toEqual([steer("One"), steer("Two")]);
    });

    it("shows the whole text before a card that cannot hold it, and names each question by default", async () => {
      const { bench, events } = await runnerTurn();
      const options = Array.from({ length: 12 }, (_, index) => `choice ${index} ${"o".repeat(38)}`);
      const questions = Array.from({ length: 7 }, (_, index) => ({ title: `Q${index}?`, options }));
      const text = questions
        .map(({ title }) => [title, ...options.map((option) => `- ${option}`)].join("\n"))
        .join("\n\n");
      expect(text.length).toBeGreaterThan(4_000);
      const item = { type: "agentMessage", id: "ask", text, questions };
      bench.codex.notify(DELTA, codexDelta("one", "Before."));
      bench.codex.notify(ITEM_END, codexParams({ item }));
      await settle();
      expect(events()).toMatchObject([
        { text: "Before." },
        { kind: "text_delta", text: `\n\n${text}` },
        { kind: "question_asked", questions: [{ question: text.slice(0, 2_000), options: [] }] },
      ]);
      await vi.advanceTimersByTimeAsync(30_000);
      const titles = questions.map(({ title }) => title).join("\n");
      expect(bench.paramsOf(STEER)).toEqual([steer(`${titles}\n${DEFAULT_ANSWER}`)]);
    });

    it.each([
      [2_000, ["question_asked"]],
      [2_001, ["text_delta", "question_asked"]],
    ])("shows a question of %i characters as %j", async (length, kinds) => {
      const { bench, events } = await runnerTurn();
      bench.codex.notify(ITEM_END, codexQuestion("ask", "t".repeat(length), null));
      await settle();
      expect(events().map(({ kind }) => kind)).toEqual(kinds);
    });

    it("masks a token across the cut of a card, in the card and in the text before it", async () => {
      const { bench, events } = await runnerTurn();
      const token = bench.session.tokens()[0] ?? "";
      const title = `${"a".repeat(1_995)}${token} end`;
      bench.codex.notify(ITEM_END, codexQuestion("ask", title, null));
      await settle();
      expect(leaksOf(JSON.stringify(events()), [token])).toEqual([]);
      expect(events()).toMatchObject([
        { kind: "text_delta", text: `${"a".repeat(1_995)}<token> end` },
        { kind: "question_asked", questions: [{ question: `${"a".repeat(1_995)}<toke` }] },
      ]);
    });

    it("gives its text and tells Codex to decide at once when the time is 0", async () => {
      const { bench, events } = await runnerTurn(0);
      bench.codex.notify(DELTA, codexDelta("one", "Before."));
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?"));
      await settle();
      expect(events()).toMatchObject([
        { text: "Before." },
        { text: "\n\nWhich one?\n- red\n- blue" },
      ]);
      expect(bench.paramsOf(STEER)).toEqual([steer(`Which one?\n${DEFAULT_ANSWER}`)]);
    });

    it("never loses the text of a question that comes with the end of the turn", async () => {
      const { bench, events } = await runnerTurn();
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?", null));
      bench.codex.notify(END, codexEnd("completed"));
      await settle();
      expect(JSON.stringify(events()).split("Which one?")).toHaveLength(2);
      expect(events().at(-1)).toEqual(COMPLETED);
      const opened = events().filter(({ kind }) => kind === "question_asked");
      const ended = events().filter(({ kind }) => kind === "question_closed");
      expect(ended).toHaveLength(opened.length);
    });

    it("gives the text of a question that came, with the end, before the answer to the start", async () => {
      const bench = await benchCodexDriver();
      bench.codex.holdTurnStarts();
      const start = Promise.withResolvers<unknown>();
      bench.codex.answer(TURN, () => start.promise);
      const turn = await startTurn(bench);
      bench.codex.notify("turn/started", { ...codexParams(), turn: { id: CODEX_TURN.turnId } });
      bench.codex.notify(ITEM_END, codexQuestion("ask", "Which one?", null));
      bench.codex.notify(END, codexEnd("completed"));
      start.resolve({ turn: { id: CODEX_TURN.turnId } });
      await settle();
      expect(turn.events).toEqual([
        MODEL_USED,
        { kind: "text_delta", text: "Which one?" },
        COMPLETED,
      ]);
    });
  });
});
