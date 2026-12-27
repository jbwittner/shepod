import { type AgentEvent, AgentEventKind, CommandTool } from "@jbwittner/shepod-common";
import { z } from "zod";

import { CodexNotification, CodexStatus } from "./codex-notification.ts";
import {
  CODEX_QUESTION,
  type CodexQuestion,
  type CodexQuestionItem,
  isWholeIn,
  readQuestions,
} from "./codex-questions.ts";
import { CodexStepLimit } from "./codex-step-limit.ts";
import {
  CodexSubagents,
  type RunningSubagent,
  SUBAGENT_ITEM,
  SubagentActivity,
} from "./codex-subagents.ts";
import { endDetails, type RawCommandEnd, startDetails } from "./command-details.ts";
import { oneLine } from "./one-line.ts";
import { TokenRedactor } from "./token-redactor.ts";

/** The items of Codex that are read: the agent's messages, and its tools. */
const ItemType = {
  message: "agentMessage",
  command: "commandExecution",
  patch: "fileChange",
  webSearch: "webSearch",
  mcpTool: "mcpToolCall",
  dynamicTool: "dynamicToolCall",
} as const;

/** The names that the user reads for the tools to which Codex gives none. */
const ToolName = {
  command: CommandTool.codex,
  patch: "patch",
  webSearch: "web_search",
  subagent: "sub_agent",
} as const;

/** The reason that Codex gives when ChatGPT refuses its login. */
const UNAUTHORIZED = "unauthorized";

/** What the user reads then: the words of Codex name neither the agent nor the command. */
const REFUSED_LOGIN_MESSAGE =
  'ChatGPT refused the login of this agent: run "codex login --device-auth" in it.';

/** Separates two messages of the agent, whatever came between them: the front end adds nothing. */
const PARAGRAPH_BREAK = "\n\n";

/** Between the files of a patch. */
const PATH_SEPARATOR = ", ";

/** Which thread and turn a notification is about; those of the whole agent have neither. */
const OwnerSchema = z.object({
  threadId: z.string(),
  turnId: z.string().nullish(),
  turn: z.object({ id: z.string() }).nullish(),
});

/** Why a turn failed. The reason is a text, or an object with details. */
const CodexErrorSchema = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() });

const ErrorSchema = z.object({ error: CodexErrorSchema, willRetry: z.boolean() });

const EndSchema = z.object({
  turn: z.object({ status: z.string(), error: CodexErrorSchema.nullish() }),
});

const DeltaSchema = z.object({ itemId: z.string(), delta: z.string() });

const ReroutedSchema = z.object({ toModel: z.string() });

/** The tokens of the whole thread, which Codex says at the end of each step. */
const UsageSchema = z.object({
  tokenUsage: z.object({ total: z.object({ totalTokens: z.number() }) }),
});

/** The questions of a message; those that cannot be read must not hide its text. */
const QuestionsSchema = z
  .array(z.object({ title: z.string(), options: z.array(z.string()).nullish() }))
  .nullish()
  .catch(undefined);

/** What is read of an item, whatever its type. */
const ItemSchema = z.object({
  type: z.string(),
  id: z.string(),
  kind: z.string().nullish().catch(undefined),
  text: z.string().nullish(),
  questions: QuestionsSchema,
  command: z.string().nullish(),
  changes: z.array(z.object({ path: z.string() })).nullish(),
  query: z.string().nullish(),
  server: z.string().nullish(),
  tool: z.string().nullish(),
  arguments: z.unknown().optional(),
  status: z.string().nullish(),
  exitCode: z.number().nullish(),
  /** Both outputs of a command, in one text; null when it printed nothing, or did not run. */
  aggregatedOutput: z.string().nullish().catch(undefined),
  success: z.boolean().nullish(),
});

const ItemParamsSchema = z.object({ item: ItemSchema });

type CodexItem = z.infer<typeof ItemSchema>;
type CodexError = z.infer<typeof CodexErrorSchema>;

/** The event of the end of a tool. */
type ToolFinished = Extract<AgentEvent, { kind: typeof AgentEventKind.toolFinished }>;

/** A tool that runs; its parent is the tool of the sub-agent that uses it, none for the agent itself. */
type OpenTool = { id: string; parent: string | undefined };

/** What a notification gives: events for the user, or a question that is still to be shown. */
export type CodexOutput = AgentEvent | CodexQuestion;

/** The turn that is followed, and the model that it was started with. */
export type FollowedTurn = { threadId: string; turnId: string; model: string };

/**
 * Turns the notifications of Codex into the events of one turn, without any token. They are kept
 * until begin(), since the first ones may come before the turn is known.
 */
export class CodexEvents {
  /** The only one of the turn: a token may come in several pieces. */
  readonly #redactor: TokenRedactor;
  /** What came before begin(), of any conversation. */
  #early: { method: string; params: unknown }[] = [];
  /** Undefined until begin(). */
  #turn: FollowedTurn | undefined;
  #hasEnded = false;
  #model = "";
  /** The message that gave the last text; undefined before the first text. */
  #lastMessageId: string | undefined;
  /** What was streamed of each message that is not complete. */
  readonly #streamed = new Map<string, string>();
  /** The tools that run, by the key of their id and of the sub-agent that uses them. */
  readonly #openTools = new Map<string, OpenTool>();
  readonly #subagents = new CodexSubagents();
  #lastError: CodexError | undefined;
  #isRetrying = false;
  #isLoginRefused = false;
  /** Undefined when the profile sets no limit. */
  readonly #stepLimit: CodexStepLimit | undefined;

  /**
   * The events of a turn that is not known yet, which may take this many steps, or any number; the
   * function gives the tokens to hide.
   */
  constructor(tokens: () => readonly string[], maxTurns?: number) {
    this.#redactor = new TokenRedactor(tokens, { isAnyJwtHidden: true });
    if (maxTurns !== undefined) {
      this.#stepLimit = new CodexStepLimit(maxTurns);
    }
  }

  /** True while the last event of the turn is an error after which Codex tries again by itself. */
  get isRetrying(): boolean {
    return this.#isRetrying;
  }

  /** True once the turn failed because ChatGPT refused the login. */
  get isLoginRefused(): boolean {
    return this.#isLoginRefused;
  }

  /** True once the turn needs more steps than its profile allows: it is then to be interrupted. */
  get isStepLimitReached(): boolean {
    return this.#stepLimit?.isReached === true;
  }

  /** Follows this turn: gives its model, then the events that came before the turn was known. */
  begin(turn: FollowedTurn): CodexOutput[] {
    this.#turn = turn;
    const events: CodexOutput[] = this.#nameModel(turn.model);
    for (const { method, params } of this.#early) {
      events.push(...this.receive(method, params));
    }
    this.#early = [];
    return events;
  }

  /** The events or the question that a notification gives; none for another thread or turn, nor after the end. */
  receive(method: string, params: unknown): CodexOutput[] {
    let events: CodexOutput[] = [];
    if (!this.#hasEnded && this.#turn === undefined) {
      this.#early.push({ method, params });
    } else if (!this.#hasEnded) {
      const owner = OwnerSchema.safeParse(params).data;
      const turnId = owner?.turnId ?? owner?.turn?.id;
      const isMine = owner?.threadId === this.#turn?.threadId && turnId === this.#turn?.turnId;
      if (isMine) {
        events = this.#read(method, params);
      } else if (turnId !== undefined) {
        this.#countStep(method, params, turnId);
        events = this.#readStep(method, params, turnId);
      }
      this.#subagents.receive(method, params);
      events.push(...this.#showSubagents(method, params));
    }
    return events;
  }

  /**
   * Ends the turn with this event: gives before it the text held back, and closes as failed the tools
   * still open, of which Codex says nothing more. Gives nothing the second time.
   */
  end(final: AgentEvent): AgentEvent[] {
    const events: AgentEvent[] = [];
    if (!this.#hasEnded) {
      this.#hasEnded = true;
      this.#isRetrying = false;
      events.push(...toTextEvents(this.#redactor.flush()));
      const ownTools = [...this.#openTools.values()].filter(({ parent }) => parent === undefined);
      for (const { id } of ownTools) {
        events.push(this.#closeTool({ id, parent: undefined }, true));
      }
      let redacted = final;
      if (final.kind === AgentEventKind.failed) {
        redacted = { kind: final.kind, message: this.#redactor.redact(final.message) };
      }
      events.push(redacted);
    }
    return events;
  }

  /** What a notification of this turn gives; what cannot be read gives none. */
  #read(method: string, params: unknown): CodexOutput[] {
    let events: CodexOutput[] = [];
    this.#isRetrying = false;
    if (method === CodexNotification.textDelta) {
      const piece = DeltaSchema.safeParse(params).data;
      if (piece !== undefined) {
        events = this.#addText(piece.itemId, piece.delta);
      }
    } else if (method === CodexNotification.itemStarted) {
      const item = ItemParamsSchema.safeParse(params).data?.item;
      if (item !== undefined) {
        // This news comes at any time, and is no part of a step.
        const isNews = item.type === SUBAGENT_ITEM && item.kind === SubagentActivity.completed;
        if (!isNews) {
          this.#stepLimit?.startItem(item.type);
        }
        events = this.#startItem(item);
      }
    } else if (method === CodexNotification.itemCompleted) {
      const item = ItemParamsSchema.safeParse(params).data?.item;
      if (item !== undefined) {
        this.#stepLimit?.completeItem(item.type);
        events = this.#completeItem(item);
      }
    } else if (method === CodexNotification.usageUpdated) {
      const usage = UsageSchema.safeParse(params).data?.tokenUsage;
      if (usage !== undefined) {
        this.#stepLimit?.endStep(usage.total.totalTokens);
      }
    } else if (method === CodexNotification.modelRerouted) {
      const rerouted = ReroutedSchema.safeParse(params).data;
      if (rerouted !== undefined) {
        events = this.#nameModel(rerouted.toModel);
      }
    } else if (method === CodexNotification.error) {
      // Gives no event: the end of the turn follows, unless Codex tries again.
      const failure = ErrorSchema.safeParse(params).data;
      this.#lastError = failure?.error;
      this.#isRetrying = failure?.willRetry === true;
    } else if (method === CodexNotification.turnCompleted) {
      events = this.end(this.#readEnd(params));
    }
    return events;
  }

  /** Counts what a notification of this turn of a sub-agent says of its steps; nothing for another thread. */
  #countStep(method: string, params: unknown, turnId: string): void {
    const threadId = this.#turn?.threadId ?? "";
    const running = this.#subagents.runningUnder(threadId);
    const subagent = running.find((candidate) => candidate.turnId === turnId)?.threadId;
    if (subagent !== undefined && method === CodexNotification.usageUpdated) {
      const usage = UsageSchema.safeParse(params).data?.tokenUsage;
      if (usage !== undefined) {
        this.#stepLimit?.endStep(usage.total.totalTokens, subagent);
      }
    } else if (subagent !== undefined) {
      const type = ItemParamsSchema.safeParse(params).data?.item.type;
      if (type !== undefined && method === CodexNotification.itemStarted) {
        this.#stepLimit?.startItem(type, subagent);
      } else if (type !== undefined && method === CodexNotification.itemCompleted) {
        this.#stepLimit?.completeItem(type, subagent);
      }
    }
  }

  /** What this turn of a sub-agent gives as a step of its tool, if it has one: a whole message, or a tool. */
  #readStep(method: string, params: unknown, turnId: string): AgentEvent[] {
    let events: AgentEvent[] = [];
    // Only a direct sub-agent has a tool of the agent itself.
    const hasTool = this.#openTools.has(keyOf(turnId, undefined));
    const item = ItemParamsSchema.safeParse(params).data?.item;
    if (hasTool && item !== undefined && method === CodexNotification.itemStarted) {
      events = this.#startItem(item, turnId);
    } else if (hasTool && item !== undefined && method === CodexNotification.itemCompleted) {
      const text = this.#redactor.redact(item.text ?? "").trim();
      if (item.type !== ItemType.message) {
        events = this.#completeTool(item, turnId);
      } else if (text !== "") {
        const { subagentText: kind } = AgentEventKind;
        events = [{ kind, parentToolUseId: this.#redactor.redact(turnId), text, isTask: false }];
      }
    }
    return events;
  }

  /**
   * One tool for each turn of a direct sub-agent, and one step in it for each turn of its own: opened
   * when it works, closed when this ends it.
   */
  #showSubagents(method: string, params: unknown): AgentEvent[] {
    const events: AgentEvent[] = [];
    const ended = OwnerSchema.safeParse(params).data?.turn?.id;
    const isEnd = method === CodexNotification.turnCompleted;
    // After its final event, the turn gives nothing more.
    let running: RunningSubagent[] = [];
    if (!this.#hasEnded) {
      running = this.#subagents.runningUnder(this.#turn?.threadId ?? "");
    }
    const endedTool = [...this.#openTools.values()].find(({ id }) => id === ended);
    if (isEnd && endedTool !== undefined) {
      const status = EndSchema.safeParse(params).data?.turn.status;
      events.push(this.#closeTool(endedTool, status !== CodexStatus.completed));
    }
    // The nearest first: the tool of a sub-agent is open before those of its own sub-agents.
    for (const { turnId: id, task, parentThreadId } of running) {
      const isDirect = parentThreadId === this.#turn?.threadId;
      const parent = running.find(({ threadId }) => threadId === parentThreadId)?.turnId;
      const isStep = parent !== undefined && this.#openTools.has(keyOf(parent, undefined));
      const isShown = isDirect || isStep;
      if (isShown && !this.#openTools.has(keyOf(id, parent))) {
        const tool = { name: ToolName.subagent, summary: task };
        events.push(...this.#openTool({ id, parent }, tool, false));
      }
    }
    return events;
  }

  /** The final event that the end of the turn gives. */
  #readEnd(params: unknown): AgentEvent {
    const turn = EndSchema.safeParse(params).data?.turn;
    const error = turn?.error ?? this.#lastError;
    let final: AgentEvent;
    if (turn?.status === CodexStatus.completed) {
      final = { kind: AgentEventKind.completed };
    } else if (turn?.status === CodexStatus.interrupted) {
      final = { kind: AgentEventKind.stopped };
    } else if (error?.codexErrorInfo === UNAUTHORIZED) {
      this.#isLoginRefused = true;
      final = { kind: AgentEventKind.failed, message: REFUSED_LOGIN_MESSAGE };
    } else {
      final = { kind: AgentEventKind.failed, message: error?.message ?? "" };
    }
    return final;
  }

  /** Adds this text of a message, after an empty line when another message gave the text before it. */
  #addText(messageId: string, text: string): AgentEvent[] {
    let events: AgentEvent[] = [];
    if (text !== "") {
      let addedText = text;
      if (this.#lastMessageId !== undefined && this.#lastMessageId !== messageId) {
        addedText = PARAGRAPH_BREAK + text;
      }
      this.#lastMessageId = messageId;
      this.#streamed.set(messageId, (this.#streamed.get(messageId) ?? "") + text);
      events = toTextEvents(this.#redactor.push(addedText));
    }
    return events;
  }

  /** The start of a tool, of this sub-agent if any; nothing for any other item. */
  #startItem(item: CodexItem, parent?: string): AgentEvent[] {
    let events: AgentEvent[] = [];
    const tool = describeTool(item);
    if (tool !== undefined && !this.#openTools.has(keyOf(item.id, parent))) {
      events = this.#openTool({ id: item.id, parent }, tool, item.type === ItemType.command);
    }
    return events;
  }

  /**
   * Opens this tool, after the text that need not wait unless a sub-agent uses it; a command also
   * gives its details.
   */
  #openTool(
    { id, parent }: OpenTool,
    tool: { name: string; summary: string },
    isCommand: boolean,
  ): AgentEvent[] {
    this.#openTools.set(keyOf(id, parent), { id, parent });
    const events: AgentEvent[] = [];
    const started: AgentEvent = {
      kind: AgentEventKind.toolStarted,
      toolUseId: this.#redactor.redact(id),
      name: this.#redactor.redact(tool.name),
      summary: this.#redactor.redact(oneLine(tool.summary)),
    };
    if (parent === undefined) {
      // Not flush(): the message may go on after the tool, in the middle of a token.
      events.push(...toTextEvents(this.#redactor.release()));
    } else {
      started.parentToolUseId = this.#redactor.redact(parent);
    }
    if (isCommand) {
      started.details = startDetails(tool.summary, this.#redactor);
    }
    events.push(started);
    return events;
  }

  /** The end of a tool that was started, a question, or what a message holds and that was not streamed. */
  #completeItem(item: CodexItem): CodexOutput[] {
    const events: CodexOutput[] = [];
    const questions = item.questions ?? [];
    if (item.type === ItemType.message && questions.length > 0) {
      // The letters held back are of the text before the question, and must not come after it.
      events.push(...toTextEvents(this.#redactor.release()));
      events.push(this.#readQuestion(item.id, { text: item.text ?? "", questions }));
    } else if (item.type === ItemType.message) {
      const text = item.text ?? "";
      const streamed = this.#streamed.get(item.id) ?? "";
      if (text.startsWith(streamed)) {
        events.push(...this.#addText(item.id, text.slice(streamed.length)));
      }
      this.#streamed.delete(item.id);
      // Its last letters must not wait for the next message, maybe after a long command.
      events.push(...toTextEvents(this.#redactor.release()));
    } else {
      events.push(...this.#completeTool(item));
    }
    return events;
  }

  /** The end of a tool that was started, by this sub-agent if any; nothing for any other item. */
  #completeTool(item: CodexItem, parent?: string): AgentEvent[] {
    const events: AgentEvent[] = [];
    const tool = this.#openTools.get(keyOf(item.id, parent));
    if (tool !== undefined) {
      const hasFailedStatus =
        typeof item.status === "string" && item.status !== CodexStatus.completed;
      const hasFailedExit = typeof item.exitCode === "number" && item.exitCode !== 0;
      const isError = hasFailedStatus || hasFailedExit || item.success === false;
      const finished = this.#closeTool(tool, isError);
      if (item.type === ItemType.command) {
        finished.details = endDetails(readCommandEnd(item), this.#redactor);
      }
      events.push(finished);
    }
    return events;
  }

  /** This question without any token. It comes whole, without any piece before, and counts as a message. */
  #readQuestion(messageId: string, item: CodexQuestionItem): CodexQuestion {
    let text = this.#redactor.redact(item.text);
    // Hidden before anything is cut: a piece of a token could be too short to be found.
    const shownItem: CodexQuestionItem = {
      text,
      questions: item.questions.map(({ title, options }) => ({
        title: this.#redactor.redact(title),
        options: options?.map((option) => this.#redactor.redact(option)),
      })),
    };
    if (this.#lastMessageId !== undefined) {
      text = PARAGRAPH_BREAK + text;
    }
    this.#lastMessageId = messageId;
    const questions = readQuestions(shownItem);
    return {
      kind: CODEX_QUESTION,
      item,
      questions,
      isWhole: isWholeIn(shownItem, questions),
      text: toTextEvents(text),
    };
  }

  /** Closes this tool, which is open; for a sub-agent, its own ones are forgotten, since it ends them. */
  #closeTool({ id, parent }: OpenTool, isError: boolean): ToolFinished {
    this.#openTools.delete(keyOf(id, parent));
    const toolUseId = this.#redactor.redact(id);
    const finished: ToolFinished = { kind: AgentEventKind.toolFinished, toolUseId, isError };
    if (parent === undefined) {
      for (const [key, tool] of this.#openTools) {
        if (tool.parent === id) {
          this.#openTools.delete(key);
        }
      }
    } else {
      finished.parentToolUseId = this.#redactor.redact(parent);
    }
    return finished;
  }

  /** Names the model that answers, when it is not the last one named. */
  #nameModel(model: string): AgentEvent[] {
    const events: AgentEvent[] = [];
    if (model !== this.#model) {
      this.#model = model;
      events.push({ kind: AgentEventKind.modelUsed, model: this.#redactor.redact(model) });
    }
    return events;
  }
}

/** One text for a tool: two threads may give the same id to theirs. */
function keyOf(id: string, parent: string | undefined): string {
  return JSON.stringify([id, parent]);
}

/** The name of the tool that an item is, and what it was asked to do; undefined for any other item. */
function describeTool(item: CodexItem): { name: string; summary: string } | undefined {
  let tool: { name: string; summary: string } | undefined;
  if (item.type === ItemType.command) {
    tool = { name: ToolName.command, summary: item.command ?? "" };
  } else if (item.type === ItemType.patch) {
    const paths = (item.changes ?? []).map((change) => change.path);
    tool = { name: ToolName.patch, summary: paths.join(PATH_SEPARATOR) };
  } else if (item.type === ItemType.webSearch) {
    tool = { name: ToolName.webSearch, summary: item.query ?? "" };
  } else if (item.type === ItemType.mcpTool) {
    const name = `${item.server ?? ""}.${item.tool ?? ""}`;
    tool = { name, summary: describeArguments(item.arguments) };
  } else if (item.type === ItemType.dynamicTool) {
    tool = { name: item.tool ?? "", summary: describeArguments(item.arguments) };
  }
  return tool;
}

/** What Codex says of the end of this command, with its tokens. */
function readCommandEnd({ aggregatedOutput, exitCode }: CodexItem): RawCommandEnd {
  const end: RawCommandEnd = {};
  if (typeof exitCode === "number") {
    // It ran: without an output, it printed nothing.
    end.exitCode = exitCode;
    end.output = "";
  }
  if (typeof aggregatedOutput === "string") {
    end.output = aggregatedOutput;
  }
  return end;
}

/** The arguments of a tool as JSON; empty when it has none. */
function describeArguments(values: unknown): string {
  let description = "";
  if (values !== undefined && values !== null) {
    description = JSON.stringify(values);
  }
  return description;
}

/** One event for this text, none when it is empty. */
function toTextEvents(text: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  if (text !== "") {
    events.push({ kind: AgentEventKind.textDelta, text });
  }
  return events;
}
