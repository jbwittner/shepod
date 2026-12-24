import { type AgentEvent, AgentEventKind } from "@jbwittner/shepod-common";
import { z } from "zod";

import { oneLine } from "./one-line.ts";
import { TokenRedactor } from "./token-redactor.ts";

/** The notifications of Codex that are read; every other one is ignored, and none is logged. */
const CodexNotification = {
  turnStarted: "turn/started",
  turnCompleted: "turn/completed",
  textDelta: "item/agentMessage/delta",
  itemStarted: "item/started",
  itemCompleted: "item/completed",
  modelRerouted: "model/rerouted",
  error: "error",
} as const;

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
const ToolName = { command: "command", patch: "patch", webSearch: "web_search" } as const;

/** How Codex says that a turn or an item ended; any other status is a failure. */
const CodexStatus = { completed: "completed", interrupted: "interrupted" } as const;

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

/** What is read of an item, whatever its type. */
const ItemSchema = z.object({
  type: z.string(),
  id: z.string(),
  text: z.string().nullish(),
  command: z.string().nullish(),
  changes: z.array(z.object({ path: z.string() })).nullish(),
  query: z.string().nullish(),
  server: z.string().nullish(),
  tool: z.string().nullish(),
  arguments: z.unknown().optional(),
  status: z.string().nullish(),
  exitCode: z.number().nullish(),
  success: z.boolean().nullish(),
});

const ItemParamsSchema = z.object({ item: ItemSchema });

type CodexItem = z.infer<typeof ItemSchema>;
type CodexError = z.infer<typeof CodexErrorSchema>;

/** The turn that is followed, and the model that Codex announced for it. */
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
  readonly #openTools = new Set<string>();
  #lastError: CodexError | undefined;
  #isRetrying = false;
  #isLoginRefused = false;

  /** The events of a turn that is not known yet; the function gives the tokens to hide. */
  constructor(tokens: () => readonly string[]) {
    this.#redactor = new TokenRedactor(tokens);
  }

  /** True while the last event of the turn is an error after which Codex tries again by itself. */
  get isRetrying(): boolean {
    return this.#isRetrying;
  }

  /** True once the turn failed because ChatGPT refused the login. */
  get isLoginRefused(): boolean {
    return this.#isLoginRefused;
  }

  /** Follows this turn: gives its model, then the events that came before the turn was known. */
  begin(turn: FollowedTurn): AgentEvent[] {
    this.#turn = turn;
    const events = this.#nameModel(turn.model);
    for (const { method, params } of this.#early) {
      events.push(...this.receive(method, params));
    }
    this.#early = [];
    return events;
  }

  /** The last turn that this thread started before begin(), for when Codex did not answer its id. */
  findStartedTurn(threadId: string): string | undefined {
    const started = this.#early.findLast(
      ({ method, params }) =>
        method === CodexNotification.turnStarted &&
        OwnerSchema.safeParse(params).data?.threadId === threadId,
    );
    return OwnerSchema.safeParse(started?.params).data?.turn?.id;
  }

  /** The events that a notification gives; none for another thread or turn, nor after the end. */
  receive(method: string, params: unknown): AgentEvent[] {
    let events: AgentEvent[] = [];
    if (!this.#hasEnded && this.#turn === undefined) {
      this.#early.push({ method, params });
    } else if (!this.#hasEnded) {
      const owner = OwnerSchema.safeParse(params).data;
      const turnId = owner?.turnId ?? owner?.turn?.id;
      const isMine = owner?.threadId === this.#turn?.threadId && turnId === this.#turn?.turnId;
      if (isMine) {
        events = this.#read(method, params);
      }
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
      for (const id of this.#openTools) {
        events.push(this.#closeTool(id, true));
      }
      let redacted = final;
      if (final.kind === AgentEventKind.failed) {
        redacted = { kind: final.kind, message: this.#redactor.redact(final.message) };
      }
      events.push(redacted);
    }
    return events;
  }

  /** The events that a notification of this turn gives; what cannot be read gives none. */
  #read(method: string, params: unknown): AgentEvent[] {
    let events: AgentEvent[] = [];
    this.#isRetrying = false;
    if (method === CodexNotification.textDelta) {
      const piece = DeltaSchema.safeParse(params).data;
      if (piece !== undefined) {
        events = this.#addText(piece.itemId, piece.delta);
      }
    } else if (method === CodexNotification.itemStarted) {
      const item = ItemParamsSchema.safeParse(params).data?.item;
      if (item !== undefined) {
        events = this.#startItem(item);
      }
    } else if (method === CodexNotification.itemCompleted) {
      const item = ItemParamsSchema.safeParse(params).data?.item;
      if (item !== undefined) {
        events = this.#completeItem(item);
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

  /** The start of a tool, after the text that need not wait; nothing for any other item. */
  #startItem(item: CodexItem): AgentEvent[] {
    let events: AgentEvent[] = [];
    const tool = describeTool(item);
    if (tool !== undefined && !this.#openTools.has(item.id)) {
      this.#openTools.add(item.id);
      // Not flush(): the message may go on after the tool, in the middle of a token.
      events = toTextEvents(this.#redactor.release());
      events.push({
        kind: AgentEventKind.toolStarted,
        toolUseId: this.#redactor.redact(item.id),
        name: this.#redactor.redact(tool.name),
        summary: this.#redactor.redact(oneLine(tool.summary)),
      });
    }
    return events;
  }

  /** The end of a tool that was started, or what a message holds and that was not streamed. */
  #completeItem(item: CodexItem): AgentEvent[] {
    const events: AgentEvent[] = [];
    if (item.type === ItemType.message) {
      // A question of Codex comes whole, without any piece before.
      const text = item.text ?? "";
      const streamed = this.#streamed.get(item.id) ?? "";
      if (text.startsWith(streamed)) {
        events.push(...this.#addText(item.id, text.slice(streamed.length)));
      }
      this.#streamed.delete(item.id);
      // Its last letters must not wait for the next message, maybe after a long command.
      events.push(...toTextEvents(this.#redactor.release()));
    } else if (this.#openTools.has(item.id)) {
      const hasFailedStatus =
        typeof item.status === "string" && item.status !== CodexStatus.completed;
      const hasFailedExit = typeof item.exitCode === "number" && item.exitCode !== 0;
      const isError = hasFailedStatus || hasFailedExit || item.success === false;
      events.push(this.#closeTool(item.id, isError));
    }
    return events;
  }

  /** Closes this tool, which is open. */
  #closeTool(id: string, isError: boolean): AgentEvent {
    this.#openTools.delete(id);
    return { kind: AgentEventKind.toolFinished, toolUseId: this.#redactor.redact(id), isError };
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
