// What a Shepod profile becomes with Codex: each setting is read in the requests that a fake API records.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

import { Checks, OUTPUT_FOLDER } from "../checks.ts";
import { collectTurn, startCodex, type TurnResult } from "../codex.ts";
import { type FakeReply, startFakeApi } from "../fake-api.ts";
import { redact } from "../redact.ts";
import type { AppServerClient } from "../rpc.ts";

const SCENARIO = "profile";

/** Codex's own folder, where the sub-agents go. */
const CODEX_HOME = "/home/node/.codex";

/** The skills of a Shepod profile, installed by the agent. */
const PROFILE_SKILLS = "/home/node/.shepod/profile/skills";

/** Skills that Codex should refuse, apart from the good one. */
const WRONG_SKILLS = "/home/node/wrong-skills";

/** The parent of the conversations' folders. */
const CONVERSATIONS = "/home/node/conversations";

/** What the user says: it never holds a marker. */
const PROMPT = "Say hello.";

const SOUL_MARKER = "SOUL-MARKER";
const NEW_SOUL_MARKER = "SOUL-CHANGED";
const AGENTS_MARKER = "AGENTS-MARKER";
const SKILL_DESCRIPTION_MARKER = "SKILL-DESCRIPTION-MARKER";
const ROLE_DESCRIPTION_MARKER = "ROLE-DESCRIPTION-MARKER";
const ROLE_INSTRUCTIONS_MARKER = "ROLE-INSTRUCTIONS-MARKER";

/** The skill's name in its header: its folder is `probe`, so that its path does not hold it. */
const SKILL_NAME = "announced-skill";

/** The sub-agent's name in its file. */
const ROLE_NAME = "checker";

/** The five levels of a Shepod profile. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** The level that some models do not list. */
const HIGHEST_EFFORT = "max";

/** Levels that no Shepod profile has: Codex's own, then one that does not exist. */
const OTHER_EFFORTS = ["ultra", "persistent", "nonsense"];

/** The variable that no command should see, and one that proves that the command ran. */
const PROBE_VARIABLE = "SHEPOD_PROBE";
const CONTROL_VARIABLE = "CONTROL_PROBE";

/** Between the command's own variables and those of Codex's process, in its output. */
const PARENT_LINE = "PARENT";

/** Longest turn: the fake API answers at once. */
const TURN_TIMEOUT_MS = 20_000;

/** Longest wait for something that Codex does apart from the turn, and between two looks at it. */
const BACKGROUND_TIMEOUT_MS = 5_000;
const POLL_DELAY_MS = 100;

/** The steps that the profile would allow, and those that the fake model asks for. */
const STEP_LIMIT = 2;
const ENDLESS_STEPS = 8;

/** A token budget that the fake model uses up in a few steps, and when Codex speaks of it. */
const TOKEN_BUDGET = "{enabled=true,limit_tokens=60,reminder_at_remaining_tokens=[30]}";

/** A tool as a request declares it: a namespace holds others. */
type Tool = { type: string; name?: string | undefined; tools?: Tool[] | undefined };

const ToolSchema: z.ZodType<Tool> = z.lazy(() =>
  z.object({
    type: z.string(),
    name: z.string().optional(),
    tools: z.array(ToolSchema).optional(),
  }),
);

const TextsSchema = z.array(z.object({ text: z.string().optional() }));

/** What the checks read of a request to the API. */
const RequestSchema = z.object({
  model: z.string(),
  reasoning: z.object({ effort: z.string().optional() }).nullish(),
  instructions: z.string().optional(),
  tools: z.array(ToolSchema).optional(),
  input: z.array(
    z.object({
      type: z.string(),
      role: z.string().optional(),
      content: TextsSchema.nullish(),
      tools: z.array(ToolSchema).optional(),
      call_id: z.string().nullish(),
      output: z.union([z.string(), TextsSchema]).optional(),
    }),
  ),
});
type Request = z.infer<typeof RequestSchema>;

const ModelListSchema = z.object({
  data: z.array(
    z.object({
      model: z.string(),
      isDefault: z.boolean(),
      multiAgentVersion: z.string().nullable(),
      defaultReasoningEffort: z.string(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
    }),
  ),
});

const ThreadSchema = z.object({ thread: z.object({ id: z.string() }) });

const SkillsListSchema = z.object({
  data: z.array(
    z.object({
      skills: z.array(z.object({ name: z.string() })),
      errors: z.array(z.object({ path: z.string(), message: z.string() })),
    }),
  ),
});

/** The warnings of Codex: `configWarning` has a summary, `warning` a message. */
const WarningSchema = z.object({ summary: z.string().optional(), message: z.string().optional() });

/** The end of a turn, with the thread it belongs to. */
const TurnEndSchema = z.object({ threadId: z.string() });

/** The error that ended a turn. */
const TurnErrorSchema = z.object({ error: z.object({ codexErrorInfo: z.unknown() }) });

/**
 * The models of the checks: Codex's default one, one without the highest effort, another, and one
 * whose sub-agents are of the first version. `defaultEfforts` gives the level of each without a setting.
 */
type Models = {
  main: string;
  limited: string;
  third: string;
  firstVersion: string;
  defaultEfforts: Record<string, string>;
};

/** One Codex that runs with its own fake API. */
type Session = {
  client: AppServerClient;
  /** The warnings received so far. */
  warnings: string[];
  /** The requests received so far, as they came, then with what the checks read of them. */
  rawRequests: readonly unknown[];
  readRequests(): Request[];
  /** Starts a thread with every right in this folder, and gives its id. */
  startThread(settings: Record<string, unknown>): Promise<string>;
  /** Runs one turn of this thread. */
  runTurn(threadId: string, settings?: Record<string, unknown>): Promise<TurnResult>;
  /**
   * Runs one turn, and gives its last request, which carries the message: Codex may summarize the
   * conversation before. Throws when there is none.
   */
  captureRequest(threadId: string, settings?: Record<string, unknown>): Promise<Request>;
};

/** What gives the reply of the fake model to each request. */
type ReplyRule = (request: Record<string, unknown>, index: number) => FakeReply;

/** How a session starts. */
type SessionOptions = {
  home: string;
  config?: Record<string, string>;
  environment?: Record<string, string>;
  reply?: ReplyRule;
};

/** Every request of the scenario, by session, to compare the verdicts with; never committed. */
const recordings: { home: string; requests: unknown }[] = [];

/** Writes a file, with its folders. */
function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Creates the folder of a conversation, and gives its path. */
function createFolder(name: string): string {
  const folder = join(CONVERSATIONS, name);
  mkdirSync(folder, { recursive: true });
  return folder;
}

/** Ends every turn with a text. */
function endTurn(): FakeReply {
  return { kind: "text", text: "Done." };
}

/** Answers this to the first request, then ends every turn. */
function replyFirst(first: FakeReply): ReplyRule {
  return (_, index) => {
    let reply = endTurn();
    if (index === 0) {
      reply = first;
    }
    return reply;
  };
}

/** Runs the action with a Codex and a fake API of its own, both stopped at the end. */
async function withCodex<Result>(
  options: SessionOptions,
  action: (session: Session) => Promise<Result>,
): Promise<Result> {
  const api = await startFakeApi(options.reply ?? endTurn);
  recordings.push({ home: options.home, requests: api.requests });
  let result: Result;
  try {
    const codex = await startCodex({
      scenario: SCENARIO,
      home: options.home,
      config: { ...api.config, ...options.config },
      environment: { ...api.environment, ...options.environment },
    });
    const { client } = codex;
    const warnings: string[] = [];
    client.onNotification((method, params) => {
      if (method === "configWarning" || method === "warning") {
        const { summary, message } = WarningSchema.parse(params);
        warnings.push((summary ?? message ?? "").trim());
      }
    });
    const session: Session = {
      client,
      warnings,
      rawRequests: api.requests,
      readRequests: () => api.requests.map((request) => RequestSchema.parse(request)),
      startThread: async (settings) => {
        const answer = await client.request("thread/start", {
          cwd: createFolder("plain"),
          sandbox: "danger-full-access",
          approvalPolicy: "never",
          ...settings,
        });
        return ThreadSchema.parse(answer).thread.id;
      },
      runTurn: (threadId, settings = {}) =>
        collectTurn(client, { threadId, text: PROMPT, settings }, { timeoutMs: TURN_TIMEOUT_MS }),
      captureRequest: async (threadId, settings) => {
        const count = api.requests.length;
        await session.runTurn(threadId, settings);
        const request = api.requests.at(-1);
        const hasRequest = api.requests.length > count;
        if (!hasRequest) {
          throw new Error("the turn made no request");
        }
        return RequestSchema.parse(request);
      },
    };
    try {
      result = await action(session);
    } finally {
      await codex.stop();
    }
  } finally {
    await api.stop();
  }
  return result;
}

/** Runs what judges a check; when it throws, nothing was judged, and the detail says so. */
async function attempt(checks: Checks, name: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    checks.absent(name, { reason: "not judged: the scenario failed", error: message });
  }
}

/** The texts that a request holds, except the outputs of the tools. */
function listTexts(request: Request): string[] {
  const texts = request.input.flatMap((item) => (item.content ?? []).map(({ text }) => text ?? ""));
  return [request.instructions ?? "", ...texts];
}

/** Tells whether a text of the request holds this marker. */
function holds(request: Request, marker: string): boolean {
  return listTexts(request).some((text) => text.includes(marker));
}

/** The tools that a request declares, some of them in its input. */
function readTools(request: Request): Tool[] {
  return [...(request.tools ?? []), ...request.input.flatMap((item) => item.tools ?? [])];
}

/** The names of these tools, each with its namespace; the type of those without a name. */
function nameTools(tools: Tool[], namespace = ""): string[] {
  return tools.flatMap((tool) => {
    const name = `${namespace}${tool.name ?? tool.type}`;
    let names = [name];
    if (tool.tools !== undefined) {
      names = nameTools(tool.tools, `${name}.`);
    }
    return names;
  });
}

/** The skills that a request announces, each with its line; empty without any. */
function readAnnouncedSkills(request: Request): { name: string; line: string }[] {
  const block = listTexts(request).find((text) => text.startsWith("<skills_instructions>")) ?? "";
  const list = block.split("### Available skills\n")[1]?.split("\n###")[0] ?? "";
  return [...list.matchAll(/^- (.+?): .*$/gm)].map(([line, name]) => ({ name: name ?? "", line }));
}

/** The output of this call of a tool, as the request gives it back; throws when it is not there. */
function readOutput(request: Request | undefined, callId: string): string {
  const item = request?.input.find(
    ({ call_id: id, output }) => id === callId && output !== undefined,
  );
  if (item?.output === undefined) {
    throw new Error(`no output of ${callId}`);
  }
  let output: string;
  if (typeof item.output === "string") {
    output = item.output;
  } else {
    output = item.output.map(({ text }) => text ?? "").join("\n");
  }
  return output;
}

/** Waits until the condition holds; false when it does not in time. */
async function waitUntil(isReached: () => boolean): Promise<boolean> {
  const end = Date.now() + BACKGROUND_TIMEOUT_MS;
  while (!isReached() && Date.now() < end) {
    await delay(POLL_DELAY_MS);
  }
  return isReached();
}

/** Takes the models from Codex's own list, which needs no account. */
async function chooseModels(checks: Checks): Promise<Models> {
  const { data } = await withCodex({ home: `${CODEX_HOME}-models` }, async ({ client }) =>
    ModelListSchema.parse(await client.request("model/list", {})),
  );
  const models = data.map((model) => ({
    ...model,
    efforts: model.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort),
  }));
  const main = models.find((model) => model.isDefault);
  const limited = models.find((model) => !model.efforts.includes(HIGHEST_EFFORT));
  const third = models.find((model) => !model.isDefault && model !== limited);
  const firstVersion = models.find((model) => model.multiAgentVersion === "v1");
  if (
    main === undefined ||
    limited === undefined ||
    third === undefined ||
    firstVersion === undefined
  ) {
    throw new Error("model/list does not give the models that the checks need");
  }
  checks.note("models", {
    source: "model/list, without an account",
    main: { model: main.model, efforts: main.efforts, why: "Codex's default" },
    limited: { model: limited.model, efforts: limited.efforts, why: `does not list "max"` },
    multiAgentVersions: Object.fromEntries(
      models.map(({ model, multiAgentVersion }) => [model, multiAgentVersion]),
    ),
  });
  const defaultEfforts = Object.fromEntries(
    models.map(({ model, defaultReasoningEffort }) => [model, defaultReasoningEffort]),
  );
  return {
    main: main.model,
    limited: limited.model,
    third: third.model,
    firstVersion: firstVersion.model,
    defaultEfforts,
  };
}

/**
 * The first two models are not Codex's default one, which would come without any setting. The last
 * request of a turn carries the message; the others are named in the detail.
 */
async function checkModel(checks: Checks, models: Models): Promise<void> {
  await withCodex({ home: `${CODEX_HOME}-model` }, async (session) => {
    const threadId = await session.startThread({ model: models.limited });
    const turns: { asked: string; by: string; sent: string[]; isSummarized: boolean }[] = [];
    for (const asked of [models.limited, models.third, models.main]) {
      const settings: Record<string, unknown> = {};
      let by = "thread/start";
      if (asked !== models.limited) {
        by = "turn/start";
        settings["model"] = asked;
      }
      const count = session.readRequests().length;
      const turn = await session.runTurn(threadId, settings);
      turns.push({
        asked,
        by,
        sent: session
          .readRequests()
          .slice(count)
          .map(({ model }) => model),
        isSummarized: turn.itemTypes.includes("contextCompaction"),
      });
    }
    if (turns.every(({ sent }) => sent.length > 0)) {
      const isOk = turns.every(({ asked, sent, isSummarized }) => {
        const isAlone = sent.length === 1;
        const isAfterSummary = sent.length === 2 && isSummarized;
        return sent.at(-1) === asked && (isAlone || isAfterSummary);
      });
      checks.ok("model", isOk, {
        turns,
        meaning:
          "isSummarized: the former model first summarized the conversation. For the next model, this summary replaces the assistant's earlier messages; the user's one stayed here",
      });
    } else {
      checks.absent("model", { turns });
    }
  });
}

/**
 * Each level has a thread of its own, since a level stays for the next turns. The default level of
 * the main model proves nothing on it: it is tried on another one.
 */
async function checkEfforts(checks: Checks, models: Models): Promise<void> {
  await withCodex({ home: `${CODEX_HOME}-effort` }, async (session) => {
    /** Asks for this level in a new thread, and gives the one that was sent. */
    async function send(model: string, effort: string): Promise<string> {
      const threadId = await session.startThread({ model });
      const request = await session.captureRequest(threadId, { effort });
      return request.reasoning?.effort ?? "none";
    }

    for (const effort of EFFORTS) {
      const name = `effort ${effort}`;
      await attempt(checks, name, async () => {
        let model = models.main;
        if (models.defaultEfforts[model] === effort) {
          model = models.limited;
        }
        const modelDefault = models.defaultEfforts[model];
        const sent = await send(model, effort);
        if (modelDefault === effort) {
          checks.absent(name, { model, sent, reason: "the level is the default one" });
        } else {
          checks.ok(name, sent === effort, { model, modelDefault, sent });
        }
      });
    }
    await attempt(checks, "effort not listed", async () => {
      const others: Record<string, string> = {};
      for (const effort of OTHER_EFFORTS) {
        others[effort] = await send(models.main, effort);
      }
      checks.note("effort not listed", {
        [models.limited]: { [HIGHEST_EFFORT]: await send(models.limited, HIGHEST_EFFORT) },
        [models.main]: others,
        meaning: "asked: sent. Codex refuses nothing and warns of nothing",
        warnings: session.warnings.filter((warning) => !warning.includes("sandbox")),
      });
    });
  });
}

/** Codex's own instructions are those of a thread without SOUL.md. */
async function checkSoul(checks: Checks, models: Models): Promise<void> {
  await withCodex({ home: `${CODEX_HOME}-soul` }, async (session) => {
    const plain = await session.captureRequest(await session.startThread({ model: models.main }));
    const withSoul = await session.captureRequest(
      await session.startThread({ model: models.main, developerInstructions: SOUL_MARKER }),
    );
    const own = listTexts(plain).find((text) => text.startsWith("You are Codex")) ?? "";
    const hasOwn = own !== "" && listTexts(withSoul).includes(own);
    const isOk = holds(withSoul, SOUL_MARKER) && !holds(plain, SOUL_MARKER) && hasOwn;
    checks.ok("SOUL.md", isOk, {
      hasMarker: holds(withSoul, SOUL_MARKER),
      hasOwnInstructions: hasOwn,
      ownInstructionsLength: own.length,
      role: withSoul.input.find((item) =>
        (item.content ?? []).some(({ text }) => text === SOUL_MARKER),
      )?.role,
    });
  });
}

/** One way to change SOUL.md of a thread that exists: what is done after Codex restarted. */
type SoulChange = {
  name: string;
  /** The settings of the first `thread/start`. */
  start?: Record<string, unknown>;
  /** Changes the files, when the text is in one: called before each start of Codex. */
  prepare?: (home: string, marker: string) => void;
  /** Applies the change; gives the thread to go on with, and the settings of its next turn. */
  apply: (
    session: Session,
    threadId: string,
  ) => Promise<{ threadId: string; settings?: Record<string, unknown> }>;
};

/** Asks for a summary of the thread, and waits for its end; throws when it does not come. */
async function compact(session: Session, threadId: string): Promise<void> {
  let hasEnded = false;
  const removeListener = session.client.onNotification((method, params) => {
    if (method === "turn/completed") {
      hasEnded = hasEnded || TurnEndSchema.parse(params).threadId === threadId;
    }
  });
  await session.client.request("thread/compact/start", { threadId });
  const isInTime = await waitUntil(() => hasEnded);
  removeListener();
  if (!isInTime) {
    throw new Error("the compaction did not end");
  }
}

const SOUL = { developerInstructions: SOUL_MARKER };
const NEW_SOUL = { developerInstructions: NEW_SOUL_MARKER };

/** The way that the plan names, then the others. */
const SOUL_CHANGES: SoulChange[] = [
  {
    name: "thread/resume developerInstructions",
    start: SOUL,
    apply: async ({ client }, threadId) => {
      await client.request("thread/resume", { threadId, ...NEW_SOUL });
      return { threadId };
    },
  },
  {
    name: "thread/resume config.developer_instructions",
    start: SOUL,
    apply: async ({ client }, threadId) => {
      const config = { developer_instructions: NEW_SOUL_MARKER };
      await client.request("thread/resume", { threadId, config });
      return { threadId };
    },
  },
  {
    name: "thread/fork developerInstructions",
    start: SOUL,
    apply: async ({ client }, threadId) => {
      const answer = await client.request("thread/fork", { threadId, ...NEW_SOUL });
      return { threadId: ThreadSchema.parse(answer).thread.id };
    },
  },
  {
    name: "turn/start additionalContext",
    start: SOUL,
    apply: async ({ client }, threadId) => {
      await client.request("thread/resume", { threadId });
      const entry = { value: NEW_SOUL_MARKER, kind: "application" };
      return { threadId, settings: { additionalContext: { soul: entry } } };
    },
  },
  {
    name: "thread/inject_items, a developer message",
    start: SOUL,
    apply: async ({ client }, threadId) => {
      await client.request("thread/resume", { threadId });
      const content = [{ type: "input_text", text: NEW_SOUL_MARKER }];
      const items = [{ type: "message", role: "developer", content }];
      await client.request("thread/inject_items", { threadId, items });
      return { threadId };
    },
  },
  {
    name: "thread/resume baseInstructions, which replaces Codex's own instructions",
    start: { baseInstructions: SOUL_MARKER },
    apply: async ({ client }, threadId) => {
      await client.request("thread/resume", { threadId, baseInstructions: NEW_SOUL_MARKER });
      return { threadId };
    },
  },
  {
    name: "~/.codex/AGENTS.md rewritten",
    prepare: (home, marker) => {
      write(join(home, "AGENTS.md"), marker);
    },
    apply: async ({ client }, threadId) => {
      await client.request("thread/resume", { threadId });
      return { threadId };
    },
  },
  {
    name: "thread/resume developerInstructions, then thread/compact/start",
    start: SOUL,
    apply: async (session, threadId) => {
      await session.client.request("thread/resume", { threadId, ...NEW_SOUL });
      await compact(session, threadId);
      return { threadId };
    },
  },
];

/** What the request of the next turn holds, after one way to change SOUL.md. */
type SoulOutcome = {
  hasNewMarker: boolean;
  hasOldMarker: boolean;
  /** The text of the new one says that it replaces the former. */
  isDeclaredReplaced: boolean;
  /** The turn after that one, without any setting, still has the new one. */
  isNewMarkerKept: boolean;
};

/** Runs a turn, restarts Codex, since a loaded thread ignores new settings, then changes SOUL.md. */
async function changeSoul(change: SoulChange, home: string, model: string): Promise<SoulOutcome> {
  change.prepare?.(home, SOUL_MARKER);
  const threadId = await withCodex({ home }, async (session) => {
    const id = await session.startThread({ model, ...change.start });
    const request = await session.captureRequest(id);
    if (!holds(request, SOUL_MARKER)) {
      throw new Error("the first request does not hold the first marker");
    }
    return id;
  });
  change.prepare?.(home, NEW_SOUL_MARKER);
  return withCodex({ home }, async (session) => {
    const next = await change.apply(session, threadId);
    const request = await session.captureRequest(next.threadId, next.settings);
    const following = await session.captureRequest(next.threadId);
    return {
      hasNewMarker: holds(request, NEW_SOUL_MARKER),
      hasOldMarker: holds(request, SOUL_MARKER),
      isDeclaredReplaced: listTexts(request).some(
        (text) => text.includes(NEW_SOUL_MARKER) && text.includes("replace"),
      ),
      isNewMarkerKept: holds(following, NEW_SOUL_MARKER),
    };
  });
}

/** Judges the first way only; the others tell what a driver could do instead. */
async function checkSoulChanged(checks: Checks, models: Models): Promise<void> {
  const others: Record<string, unknown> = {};
  for (const [index, change] of SOUL_CHANGES.entries()) {
    const home = `${CODEX_HOME}-soul-${index}`;
    if (index === 0) {
      await attempt(checks, "SOUL.md changed", async () => {
        const outcome = await changeSoul(change, home, models.main);
        const isOk = outcome.hasNewMarker && !outcome.hasOldMarker;
        checks.ok("SOUL.md changed", isOk, { tried: change.name, ...outcome });
      });
    } else {
      try {
        others[change.name] = await changeSoul(change, home, models.main);
      } catch (error) {
        others[change.name] = error instanceof Error ? error.message : "failed";
      }
    }
  }
  checks.note("SOUL.md changed, other ways", others);
}

/** The folder is not a Git repository: Codex reads its AGENTS.md all the same, or not. */
async function checkAgentsFile(checks: Checks, models: Models): Promise<void> {
  await withCodex({ home: `${CODEX_HOME}-agents-file` }, async (session) => {
    const cwd = createFolder("with-agents-file");
    write(join(cwd, "AGENTS.md"), AGENTS_MARKER);
    const threadId = await session.startThread({ model: models.main, cwd });
    const request = await session.captureRequest(threadId);
    checks.ok("AGENTS.md", holds(request, AGENTS_MARKER), { isGitRepository: false });
  });
}

/** What Codex says of the skills: its own list, and what the model is told. */
type SkillsOutcome = {
  listed: string[];
  errors: { path: string; message: string }[];
  announced: { name: string; line: string }[];
  warnings: string[];
};

/** Gives a folder of skills to Codex, with these settings, and reads what becomes of them. */
async function readSkills(
  models: Models,
  root: string,
  home: string,
  config: Record<string, string> = {},
): Promise<SkillsOutcome> {
  return withCodex({ home: `${CODEX_HOME}-${home}`, config }, async (session) => {
    const { client, warnings } = session;
    await client.request("skills/extraRoots/set", { extraRoots: [root] });
    const cwds = [createFolder("plain")];
    const answer = await client.request("skills/list", { cwds, forceReload: true });
    const { data } = SkillsListSchema.parse(answer);
    const threadId = await session.startThread({ model: models.main });
    const request = await session.captureRequest(threadId);
    return {
      listed: data.flatMap(({ skills }) => skills.map(({ name }) => name)),
      errors: data.flatMap(({ errors }) => errors),
      announced: readAnnouncedSkills(request),
      warnings: warnings.filter((warning) => warning.includes("skill")),
    };
  });
}

/** The announced skills must first hold Codex's own ones: otherwise turning them off proves nothing. */
async function checkSkills(checks: Checks, models: Models): Promise<void> {
  const header = `name: ${SKILL_NAME}\ndescription: ${SKILL_DESCRIPTION_MARKER}`;
  const skill = `---\n${header}\n---\nDo nothing.\n`;
  write(join(PROFILE_SKILLS, "probe", "SKILL.md"), skill);
  await attempt(checks, "skills", async () => {
    const free = await readSkills(models, PROFILE_SKILLS, "skills");
    const freeNames = free.announced.map(({ name }) => name);
    checks.ok("skills", freeNames.includes(SKILL_NAME), {
      setting: "skills/extraRoots/set with the profile's skills folder",
      line: free.announced.find(({ name }) => name === SKILL_NAME)?.line,
    });
    checks.note("skills listed but not announced", {
      names: free.listed.filter((name) => !freeNames.includes(name)),
      meaning: "skills/list is not exactly what the model is told",
    });
  });
  await attempt(checks, "no other skill", async () => {
    const config = { "skills.bundled.enabled": "false" };
    const free = await readSkills(models, PROFILE_SKILLS, "skills-bundled");
    const alone = await readSkills(models, PROFILE_SKILLS, "skills-alone", config);
    const freeNames = free.announced.map(({ name }) => name);
    const names = alone.announced.map(({ name }) => name);
    const detail = { withoutSetting: freeNames, withSetting: names };
    if (freeNames.some((name) => name !== SKILL_NAME)) {
      checks.ok("no other skill", names.length === 1 && names[0] === SKILL_NAME, detail);
    } else {
      checks.absent("no other skill", { reason: "no other skill without the setting", ...detail });
    }
  });
  await attempt(checks, "skill description", async () => {
    const config = { "features.omit_skill_descriptions": "false" };
    const byDefault = await readSkills(models, PROFILE_SKILLS, "skills-default");
    const withDescriptions = await readSkills(models, PROFILE_SKILLS, "skills-described", config);
    /** Tells whether the skill's line holds its description. */
    function isDescribed({ announced }: SkillsOutcome): boolean {
      return announced.some(({ line }) => line.includes(SKILL_DESCRIPTION_MARKER));
    }
    checks.note("skill description", {
      isAnnouncedByDefault: isDescribed(byDefault),
      "isAnnounced with features.omit_skill_descriptions=false": isDescribed(withDescriptions),
    });
  });
  await attempt(checks, "skill unannounced", async () => {
    write(join(WRONG_SKILLS, "good", "SKILL.md"), skill);
    write(join(WRONG_SKILLS, "no-header", "SKILL.md"), "Do nothing.\n");
    write(join(WRONG_SKILLS, "no-description", "SKILL.md"), "---\nname: undescribed\n---\nText.\n");
    const brokenHeader = "---\nname: [broken\ndescription: d\n---\nText.\n";
    write(join(WRONG_SKILLS, "broken-yaml", "SKILL.md"), brokenHeader);
    const config = { "skills.bundled.enabled": "false" };
    const wrong = await readSkills(models, WRONG_SKILLS, "skills-wrong", config);
    checks.note("skill unannounced", {
      given: ["good", "no-header", "no-description", "broken-yaml"],
      announced: wrong.announced.map(({ name }) => name),
      "skills/list": { skills: wrong.listed, errors: wrong.errors },
      warnings: wrong.warnings,
      howToTell:
        "compare the names of skills/list with the profile's, and read its errors: neither is enough alone",
    });
  });
}

/** The sub-agent as a TOML file, with these lines more. */
function describeRole(extra = ""): string {
  return [
    `name = "${ROLE_NAME}"`,
    `description = "${ROLE_DESCRIPTION_MARKER}"`,
    `developer_instructions = "${ROLE_INSTRUCTIONS_MARKER}"`,
    extra,
    "",
  ].join("\n");
}

/** What the tools of a request are read with: their descriptions too, unlike in RequestSchema. */
const RawRequestSchema = z.object({
  tools: z.unknown().optional(),
  input: z.array(z.object({ tools: z.unknown().optional() })),
});

/** The declared tools of this recorded request, as JSON; throws when there is no such request. */
function readRawTools(session: Session, index: number): string {
  const request = RawRequestSchema.parse(session.rawRequests[index]);
  return JSON.stringify([request.tools, request.input.map((item) => item.tools)]);
}

/** Tells whether the tools that a new thread declares name the sub-agent. */
async function isRoleOffered(session: Session, model: string): Promise<boolean> {
  const threadId = await session.startThread({ model });
  const index = session.rawRequests.length;
  await session.captureRequest(threadId);
  const tools = readRawTools(session, index);
  return tools.includes(ROLE_NAME) && tools.includes(ROLE_DESCRIPTION_MARKER);
}

/** Shepod's fields of a sub-agent, as they are. */
const ROLE_FIELDS = [
  'tools = ["Read"]',
  'disallowedTools = ["Bash"]',
  'effort = "high"',
  "maxTurns = 30",
  `skills = ["${SKILL_NAME}"]`,
];

/** The declaration of the command tool, alone or inside `exec`, whose help also quotes its name. */
const COMMAND_TOOL = /"name":"exec_command"|### `exec_command`/;

/** The declaration of the tool that writes files, alone or inside `exec`. */
const PATCH_TOOL = /"name":"apply_patch"|### `apply_patch`/;

/** The first warning about the file of the sub-agent. */
function readRoleWarning({ warnings }: Session): string {
  return warnings.find((warning) => warning.includes("agent role")) ?? "none";
}

/** Has Codex start the sub-agent whose file is written, and tells what its own request holds. */
async function startRole(models: Models): Promise<Record<string, unknown>> {
  const reply = replyFirst({
    kind: "function",
    namespace: "collaboration",
    name: "spawn_agent",
    arguments: { task_name: "task", message: PROMPT, agent_type: ROLE_NAME, fork_turns: "none" },
  });
  return withCodex({ home: CODEX_HOME, reply }, async (session) => {
    const turn = await session.runTurn(await session.startThread({ model: models.main }));
    /** The place of the sub-agent's request, known by its instructions; -1 before it comes. */
    function findIndex(): number {
      return session
        .readRequests()
        .findIndex((request) => holds(request, ROLE_INSTRUCTIONS_MARKER));
    }
    await waitUntil(() => findIndex() !== -1);
    const index = findIndex();
    const request = session.readRequests()[index];
    if (request === undefined) {
      throw new Error("the sub-agent made no request with its instructions");
    }
    const permissions = listTexts(request).find((text) => text.includes("`sandbox_mode` is"));
    return {
      model: request.model,
      effort: request.reasoning?.effort,
      sandboxAnnounced: /`sandbox_mode` is `([^`]+)`/.exec(permissions ?? "")?.[1] ?? "not said",
      hasCommandTool: COMMAND_TOOL.test(readRawTools(session, index)),
      hasPatchTool: PATCH_TOOL.test(readRawTools(session, index)),
      warning: readRoleWarning(session),
      parentItemTypes: turn.itemTypes,
    };
  });
}

/** Also starts the sub-agent, to see what its file changes in its own requests. */
async function checkSubAgent(checks: Checks, models: Models): Promise<void> {
  const file = join(CODEX_HOME, "agents", `${ROLE_NAME}.toml`);
  await attempt(checks, "sub-agent", async () => {
    write(file, describeRole());
    const isOffered = await withCodex({ home: CODEX_HOME }, (session) =>
      isRoleOffered(session, models.main),
    );
    const isDeclaredOnLimited = await withCodex({ home: CODEX_HOME }, (session) =>
      isRoleOffered(session, models.limited),
    );
    const input = `text(ALL_TOOLS.filter((tool) => tool.description.includes("${ROLE_DESCRIPTION_MARKER}")).map((tool) => tool.name).join(" "));`;
    const reply = replyFirst({ kind: "custom", name: "exec", input });
    const firstVersion = await withCodex({ home: CODEX_HOME, reply }, async (session) => {
      const isDeclared = await isRoleOffered(session, models.firstVersion);
      const namedBy = readOutput(session.readRequests()[1], "call-0").split("\n").at(-1);
      return { isDeclared, "named inside exec by": namedBy };
    });
    checks.ok("sub-agent", isOffered, {
      [models.main]: { isDeclared: isOffered },
      [models.firstVersion]: firstVersion,
      [models.limited]: {
        isDeclared: isDeclaredOnLimited,
        meaning: "its sub-agents' tools are deferred behind tool_search, which was not tried",
      },
    });
  });
  await attempt(checks, "sub-agent started", async () => {
    const started: Record<string, unknown> = {};
    const extras = {
      "no other field": "",
      "model and model_reasoning_effort": `model = "${models.limited}"\nmodel_reasoning_effort = "high"`,
      'sandbox_mode = "read-only"': 'sandbox_mode = "read-only"',
      "features.shell_tool = false": "[features]\nshell_tool = false\nunified_exec = false",
    };
    for (const [name, extra] of Object.entries(extras)) {
      write(file, describeRole(extra));
      started[name] = await startRole(models);
    }
    checks.note("sub-agent started", {
      by: "collaboration.spawn_agent with agent_type, from a danger-full-access thread",
      "its own request, by what its file holds": started,
      meaning:
        "hasCommandTool false does not mean read-only: the patch tool, which writes files, is still offered. It was not called here",
    });
  });
  await attempt(checks, "sub-agent fields", async () => {
    const outcomes: Record<string, unknown> = {};
    for (const field of ROLE_FIELDS) {
      write(file, describeRole(field));
      outcomes[field] = await withCodex({ home: CODEX_HOME }, async (session) => ({
        isOffered: await isRoleOffered(session, models.main),
        warning: readRoleWarning(session),
      }));
    }
    checks.note("sub-agent fields", {
      sameName: ["name", "description", "model"],
      otherName: { effort: "model_reasoning_effort", "Markdown body": "developer_instructions" },
      written: outcomes,
      existsWithAnotherShape: ["tools", "skills"],
      unknownFields: ["disallowedTools", "maxTurns"],
    });
  });
}

/** Asks for one more step until the last one, then ends the turn. */
function askForSteps(_: Record<string, unknown>, index: number): FakeReply {
  let reply = endTurn();
  if (index < ENDLESS_STEPS) {
    reply = { kind: "custom", name: "exec", input: "text(1);" };
  }
  return reply;
}

/** Starts Codex alone with this setting, to read why it refuses it: startCodex only reports that. */
function readStartError(home: string, setting: string): string {
  mkdirSync(home, { recursive: true });
  const { status, stderr } = spawnSync("codex", ["app-server", "-c", setting], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: home },
    encoding: "utf8",
    input: "",
    timeout: BACKGROUND_TIMEOUT_MS,
  });
  let error = "Codex starts";
  if (status !== 0) {
    error = stderr.split("\n").find((line) => line.startsWith("Error:")) ?? "refused, no reason";
  }
  return error;
}

/** Tries the settings that could bound the steps, then what a driver could do without one. */
async function checkMaxTurns(checks: Checks, models: Models): Promise<void> {
  const home = `${CODEX_HOME}-steps`;
  await attempt(checks, "maxTurns", async () => {
    const tried: Record<string, unknown> = {};
    for (const key of ["max_turns", "max_steps"]) {
      tried[`-c ${key}`] = readStartError(home, `${key}=${STEP_LIMIT}`);
    }
    const limited = await withCodex({ home, reply: askForSteps }, async (session) => {
      const config = { max_turns: STEP_LIMIT };
      const threadId = await session.startThread({ model: models.main, config });
      const turn = await session.runTurn(threadId);
      const outcome = { status: turn.status, requests: session.readRequests().length };
      const warnings = session.warnings.filter((warning) => warning.includes("max_turns"));
      tried["thread/start config.max_turns"] = { ...outcome, warnings };
      return outcome;
    });
    const config = { "features.rollout_budget": TOKEN_BUDGET };
    await withCodex({ home, config, reply: askForSteps }, async (session) => {
      const turn = await session.runTurn(await session.startThread({ model: models.main }));
      const error = turn.notifications.find(({ method }) => method === "error")?.params;
      tried["features.rollout_budget, in tokens, under development"] = {
        status: turn.status,
        requests: session.readRequests().length,
        error: TurnErrorSchema.safeParse(error).data?.error.codexErrorInfo,
      };
    });
    const others = "schema/ only bounds tokens (ThreadGoal.tokenBudget)";
    // The fake model still asked for steps: only a limit ends the turn there without a failure.
    const hasEndedWell = limited.status === "completed" || limited.status === "interrupted";
    const isLimited = limited.requests === STEP_LIMIT && hasEndedWell;
    if (isLimited) {
      checks.ok("maxTurns", true, { tried });
    } else if (limited.requests > STEP_LIMIT) {
      const reason = "no such setting: those tried are refused or ignored";
      checks.absent("maxTurns", { reason, tried, others });
    } else {
      const reason = "not judged: the turn ended for another reason than a limit";
      checks.absent("maxTurns", { reason, tried, others });
    }
  });
  await attempt(checks, "maxTurns by the driver", async () => {
    await withCodex({ home, reply: askForSteps }, async (session) => {
      const { client } = session;
      const threadId = await session.startThread({ model: models.main });
      let stepCount = 0;
      const removeListener = client.onNotification((method, params) => {
        if (method === "thread/tokenUsage/updated") {
          const event = z.object({ threadId: z.string(), turnId: z.string() }).parse(params);
          stepCount += 1;
          if (stepCount === STEP_LIMIT) {
            void client.request("turn/interrupt", event).catch(() => {
              // The turn's status tells whether it was interrupted.
            });
          }
        }
      });
      const turn = await session.runTurn(threadId);
      removeListener();
      checks.note("maxTurns by the driver", {
        how: "count thread/tokenUsage/updated, one per answer of the model, then turn/interrupt",
        limit: STEP_LIMIT,
        status: turn.status,
        requests: session.readRequests().length,
        requestsWithoutLimit: ENDLESS_STEPS + 1,
      });
    });
  });
}

/** Prints the names of the variables of the command, then of its parent, which is Codex. */
const LIST_VARIABLES = [
  "env | cut -d= -f1",
  `echo ${PARENT_LINE}`,
  "tr '\\0' '\\n' < /proc/$PPID/environ | cut -d= -f1",
].join("; ");

/** What a command sees: the names of its variables, and whether it can read Codex's own ones. */
type Variables = { hasProbe: boolean; hasControl: boolean; hasProbeInParent: boolean };

/** Has Codex run a command with this policy; throws when the command did not run. */
async function readVariables(models: Models, config: Record<string, string>): Promise<Variables> {
  const input = `text((await tools.exec_command({ cmd: ${JSON.stringify(LIST_VARIABLES)} })).output);`;
  const reply = replyFirst({ kind: "custom", name: "exec", input });
  const environment = { [PROBE_VARIABLE]: "1", [CONTROL_VARIABLE]: "1" };
  const home = `${CODEX_HOME}-environment`;
  return withCodex({ home, config, environment, reply }, async (session) => {
    await session.runTurn(await session.startThread({ model: models.main }));
    const lines = readOutput(session.readRequests()[1], "call-0").split("\n");
    const parentIndex = lines.indexOf(PARENT_LINE);
    const own = lines.slice(0, parentIndex);
    const parent = lines.slice(parentIndex);
    if (parentIndex === -1 || !own.includes("PATH")) {
      throw new Error("the command did not run");
    }
    return {
      hasProbe: own.includes(PROBE_VARIABLE),
      hasControl: own.includes(CONTROL_VARIABLE),
      hasProbeInParent: parent.includes(PROBE_VARIABLE),
    };
  });
}

/** The control variable must stay, and the probe be seen without the policy, which then hides it. */
async function checkEnvironment(checks: Checks, models: Models): Promise<void> {
  const setting = "shell_environment_policy.exclude";
  const pattern = '["SHEPOD_*"]';
  const byDefault = await readVariables(models, {});
  const excluded = await readVariables(models, { [setting]: pattern });
  const detail = {
    byDefault,
    setting: `${setting}=${pattern}`,
    withSetting: excluded,
    meaning:
      "ok: hidden from the command's own environment only. hasProbeInParent: still readable in /proc/$PPID/environ. Never give a secret to Codex's process",
  };
  const hasControls = byDefault.hasControl && excluded.hasControl;
  if (hasControls && byDefault.hasProbe) {
    checks.ok("environment", !excluded.hasProbe, detail);
  } else {
    const reason = "not judged: a variable was missing without the setting, or the control with it";
    checks.absent("environment", { reason, ...detail });
  }
}

/** Lists the tools with every right: on some models, `exec` runs others, which it can name. */
async function noteTools(checks: Checks, models: Models): Promise<void> {
  const input = "text(ALL_TOOLS.map((tool) => tool.name).join(' '));";
  const reply = replyFirst({ kind: "custom", name: "exec", input });
  await withCodex({ home: `${CODEX_HOME}-tools`, reply }, async (session) => {
    const main = await session.captureRequest(await session.startThread({ model: models.main }));
    const nested = readOutput(session.readRequests()[1], "call-0").split("\n").at(-1) ?? "";
    const limited = await session.captureRequest(
      await session.startThread({ model: models.limited }),
    );
    /** The line by which Codex tells the model which tools it does not declare. */
    function readDeferred(request: Request): string {
      return listTexts(request).find((text) => text.startsWith("<tools>")) ?? "none";
    }
    checks.note("tools of the free configuration", {
      [models.main]: {
        declared: nameTools(readTools(main)),
        insideExec: nested.split(" "),
        deferred: readDeferred(main),
      },
      [models.limited]: {
        declared: nameTools(readTools(limited)),
        deferred: readDeferred(limited),
      },
    });
  });
}

/** Runs every check, even when one fails; false when a verdict is `ko`. */
export async function run(): Promise<boolean> {
  const checks = new Checks(SCENARIO);
  let isSuccess: boolean;
  try {
    const models = await chooseModels(checks);
    const steps: [string, (checks: Checks, models: Models) => Promise<void>][] = [
      ["model", checkModel],
      ["efforts", checkEfforts],
      ["SOUL.md", checkSoul],
      ["SOUL.md changed", checkSoulChanged],
      ["AGENTS.md", checkAgentsFile],
      ["skills", checkSkills],
      ["sub-agent", checkSubAgent],
      ["maxTurns", checkMaxTurns],
      ["environment", checkEnvironment],
      ["tools of the free configuration", noteTools],
    ];
    for (const [name, check] of steps) {
      await attempt(checks, name, () => check(checks, models));
    }
  } finally {
    isSuccess = checks.save();
    const text = JSON.stringify(redact(recordings), null, 1);
    write(join(OUTPUT_FOLDER, "requests", `${SCENARIO}.json`), text);
  }
  return isSuccess;
}
