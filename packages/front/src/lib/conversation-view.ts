import {
  type Attachment,
  type ConversationEvent,
  ConversationEventKind,
  type Question,
  QuestionOutcome,
  type QuestionReply,
} from "@jbwittner/shepod-common";

import { MILLISECONDS_PER_SECOND } from "./remaining-time.ts";

/** States of a turn as the page shows it. */
export const TurnState = {
  waiting: "waiting",
  running: "running",
  completed: "completed",
  stopped: "stopped",
  failed: "failed",
  /** Cancelled before it started: the page does not show it. */
  cancelled: "cancelled",
} as const;

/** One of the values of TurnState. */
export type TurnStateValue = (typeof TurnState)[keyof typeof TurnState];

/** Kinds of the blocks of an answer. */
export const BlockKind = {
  text: "text",
  tool: "tool",
  contextLost: "context_lost",
  question: "question",
} as const;

/** States of a question: open, then how it ended. */
export const QuestionState = { open: "open", ...QuestionOutcome } as const;

/** One of the values of QuestionState. */
export type QuestionStateValue = (typeof QuestionState)[keyof typeof QuestionState];

/** States of a tool the agent uses. */
export const ToolState = { running: "running", done: "done", failed: "failed" } as const;

/** One of the values of ToolState. */
export type ToolStateValue = (typeof ToolState)[keyof typeof ToolState];

/** A piece of an answer: a text, a tool, a question, or the notice that the agent forgot it all. */
export type TurnBlock =
  | { kind: typeof BlockKind.text; text: string }
  | {
      kind: typeof BlockKind.tool;
      /** The number of the event that starts the tool: the core knows a command by it. */
      number: number;
      toolUseId: string;
      name: string;
      summary: string;
      state: ToolStateValue;
      /** What the sub-agent that this tool shows does; absent for any other tool, or when nothing says it. */
      work?: SubagentWork;
    }
  | { kind: typeof BlockKind.contextLost }
  | {
      kind: typeof BlockKind.question;
      questionId: string;
      questions: Question[];
      /** When the wait ends, in milliseconds, to display only; absent without a limit. */
      endsAt?: number;
      state: QuestionStateValue;
      reply?: QuestionReply;
    };

/** The block of a tool the agent uses. */
export type ToolBlock = Extract<TurnBlock, { kind: typeof BlockKind.tool }>;

/** A step of a sub-agent: a whole message, or a tool. */
export type SubagentStep = Extract<TurnBlock, { kind: typeof BlockKind.text }> | ToolBlock;

/** What a sub-agent was asked, if it is known, and its steps, without those that were not kept. */
export type SubagentWork = { task?: string; steps: SubagentStep[]; omittedSteps: number };

/** A sub-agent of which nothing is known yet. */
const NO_WORK: SubagentWork = { steps: [], omittedSteps: 0 };

/** The block of a question the agent asked. */
export type QuestionBlock = Extract<TurnBlock, { kind: typeof BlockKind.question }>;

/** A user's message and its answer so far; error is set when the turn failed. */
export type TurnView = {
  turnId: string;
  message: string;
  /** The files of the message; undefined when it has none. */
  attachments?: Attachment[];
  state: TurnStateValue;
  error?: string;
  /** The exact names of the models that answered, each once, in order. */
  models: string[];
  blocks: TurnBlock[];
};

/** A conversation as its events tell it, up to the event of this number. */
export type ConversationView = { lastNumber: number; turns: TurnView[] };

/** A conversation before its first event. */
export const EMPTY_VIEW: ConversationView = { lastNumber: 0, turns: [] };

/**
 * The view after this event. An event the view already holds gives the same view back; the turns and
 * blocks the event is not about stay the same objects, so that the page draws only what changed.
 */
export function applyEvent(view: ConversationView, event: ConversationEvent): ConversationView {
  let next = view;
  const isNew = event.number > view.lastNumber;
  if (isNew && event.kind === ConversationEventKind.userMessage) {
    const turn: TurnView = {
      turnId: event.turnId,
      message: event.text,
      state: TurnState.waiting,
      models: [],
      blocks: [],
    };
    if (event.attachments !== undefined) {
      turn.attachments = event.attachments;
    }
    next = { lastNumber: event.number, turns: [...view.turns, turn] };
  } else if (isNew) {
    const turns = view.turns.map((turn) => {
      let updated = turn;
      if (turn.turnId === event.turnId) {
        updated = updateTurn(turn, event);
      }
      return updated;
    });
    next = { lastNumber: event.number, turns };
  }
  return next;
}

/** The turn after this event, which is about it; the same turn for a kind that changes nothing. */
function updateTurn(turn: TurnView, event: ConversationEvent): TurnView {
  let updated = turn;
  if (event.kind === ConversationEventKind.turnStarted) {
    updated = { ...turn, state: TurnState.running };
  } else if (event.kind === ConversationEventKind.text) {
    const last = turn.blocks.at(-1);
    if (last?.kind === BlockKind.text) {
      const joined: TurnBlock = { kind: BlockKind.text, text: last.text + event.text };
      updated = { ...turn, blocks: [...turn.blocks.slice(0, -1), joined] };
    } else {
      updated = { ...turn, blocks: [...turn.blocks, { kind: BlockKind.text, text: event.text }] };
    }
  } else if (event.kind === ConversationEventKind.toolStarted) {
    const tool: ToolBlock = {
      kind: BlockKind.tool,
      number: event.number,
      toolUseId: event.toolUseId,
      name: event.name,
      summary: event.summary,
      state: ToolState.running,
    };
    if (event.parentToolUseId === undefined) {
      updated = { ...turn, blocks: [...turn.blocks, tool] };
    } else {
      updated = changeWork(turn, event.parentToolUseId, (work) => addStep(work, tool));
    }
  } else if (event.kind === ConversationEventKind.subagentText) {
    const { text, isTask } = event;
    updated = changeWork(turn, event.parentToolUseId, (work) => {
      let changed: SubagentWork = { ...work, task: text };
      if (!isTask) {
        changed = addStep(work, { kind: BlockKind.text, text });
      }
      return changed;
    });
  } else if (event.kind === ConversationEventKind.toolFinished) {
    const state = event.isError ? ToolState.failed : ToolState.done;
    const { toolUseId, parentToolUseId, omittedSteps } = event;
    if (parentToolUseId === undefined) {
      updated = { ...turn, blocks: finishTools(turn.blocks, state, toolUseId) };
    } else {
      updated = changeWork(turn, parentToolUseId, (work) => ({
        ...work,
        steps: finishTools(work.steps, state, toolUseId),
      }));
    }
    if (omittedSteps !== undefined) {
      updated = changeWork(updated, toolUseId, (work) => ({ ...work, omittedSteps }));
    }
  } else if (event.kind === ConversationEventKind.contextLost) {
    updated = { ...turn, blocks: [...turn.blocks, { kind: BlockKind.contextLost }] };
  } else if (event.kind === ConversationEventKind.questionAsked) {
    const question: QuestionBlock = {
      kind: BlockKind.question,
      questionId: event.questionId,
      questions: event.questions,
      state: QuestionState.open,
    };
    if (event.timeoutSeconds !== undefined) {
      question.endsAt = Date.parse(event.at) + event.timeoutSeconds * MILLISECONDS_PER_SECOND;
    }
    updated = { ...turn, blocks: [...turn.blocks, question] };
  } else if (event.kind === ConversationEventKind.questionClosed) {
    const { outcome, questionId, reply } = event;
    updated = { ...turn, blocks: closeQuestions(turn.blocks, outcome, questionId, reply) };
  } else if (event.kind === ConversationEventKind.modelUsed) {
    if (!turn.models.includes(event.model)) {
      updated = { ...turn, models: [...turn.models, event.model] };
    }
  } else if (event.kind === ConversationEventKind.turnCompleted) {
    updated = endTurn(turn, TurnState.completed);
  } else if (event.kind === ConversationEventKind.turnStopped) {
    updated = endTurn(turn, TurnState.stopped);
  } else if (event.kind === ConversationEventKind.turnFailed) {
    updated = { ...endTurn(turn, TurnState.failed), error: event.message };
  } else if (event.kind === ConversationEventKind.turnCancelled) {
    updated = endTurn(turn, TurnState.cancelled);
  }
  return updated;
}

/** The turn once the work of the sub-agent that this tool shows is changed; the same turn without this tool. */
function changeWork(
  turn: TurnView,
  toolUseId: string,
  change: (work: SubagentWork) => SubagentWork,
): TurnView {
  let updated = turn;
  const position = turn.blocks.findIndex(
    (block) => block.kind === BlockKind.tool && block.toolUseId === toolUseId,
  );
  const block = turn.blocks.at(position);
  if (position >= 0 && block?.kind === BlockKind.tool) {
    const changed: ToolBlock = { ...block, work: change(block.work ?? NO_WORK) };
    updated = { ...turn, blocks: turn.blocks.with(position, changed) };
  }
  return updated;
}

/** This work with one more step, the last. */
function addStep(work: SubagentWork, step: SubagentStep): SubagentWork {
  return { ...work, steps: [...work.steps, step] };
}

/** The turn once it ended in this state: an unfinished tool failed, an open question is cancelled. */
function endTurn(turn: TurnView, state: TurnStateValue): TurnView {
  const tools = finishTools(turn.blocks, ToolState.failed);
  return { ...turn, state, blocks: closeQuestions(tools, QuestionState.cancelled) };
}

/**
 * The blocks once the running tools have this state: the tool with this id, or all of them without an
 * id. The steps that a sub-agent leaves unfinished failed.
 */
function finishTools<Block extends TurnBlock>(
  blocks: Block[],
  state: ToolStateValue,
  toolUseId?: string,
): Block[] {
  return blocks.map((block) => {
    let finished = block;
    if (block.kind === BlockKind.tool && block.state === ToolState.running) {
      const isConcerned = toolUseId === undefined || block.toolUseId === toolUseId;
      if (isConcerned) {
        finished = { ...block, state };
        if (block.work !== undefined) {
          const steps = finishTools(block.work.steps, ToolState.failed);
          finished = { ...finished, work: { ...block.work, steps } };
        }
      }
    }
    return finished;
  });
}

/** The blocks once the open question of this id, or every open one, ended so; a reply only if answered. */
function closeQuestions(
  blocks: TurnBlock[],
  outcome: QuestionStateValue,
  questionId?: string,
  reply?: QuestionReply,
): TurnBlock[] {
  return blocks.map((block) => {
    let closed = block;
    if (block.kind === BlockKind.question && block.state === QuestionState.open) {
      const isConcerned = questionId === undefined || block.questionId === questionId;
      if (isConcerned) {
        const question: QuestionBlock = { ...block, state: outcome };
        const isAnswered = outcome === QuestionState.answered;
        if (isAnswered && reply !== undefined) {
          question.reply = reply;
        }
        closed = question;
      }
    }
    return closed;
  });
}

/** The turns that the page shows: all but the messages cancelled before they started. */
export function shownTurns(view: ConversationView): TurnView[] {
  return view.turns.filter((turn) => turn.state !== TurnState.cancelled);
}

/** The turn in progress, the one "Stop the turn" ends; undefined when none runs. */
export function runningTurn(view: ConversationView): TurnView | undefined {
  return view.turns.find((turn) => turn.state === TurnState.running);
}

/** The question the running turn waits on; undefined when there is none. */
export function openQuestion(
  view: ConversationView,
): { turnId: string; block: QuestionBlock } | undefined {
  let open: { turnId: string; block: QuestionBlock } | undefined;
  const turn = runningTurn(view);
  if (turn !== undefined) {
    for (const block of turn.blocks) {
      if (block.kind === BlockKind.question && block.state === QuestionState.open) {
        open = { turnId: turn.turnId, block };
      }
    }
  }
  return open;
}

/**
 * Whether a turn started or ended between these views, or a question opened or closed, even both; a
 * message that waits does not count.
 */
export function isTurnChanged(before: ConversationView, after: ConversationView): boolean {
  // Turns and blocks are only ever added at the end: each has the same place in both views.
  return after.turns.some((turn, index) => {
    const previous = before.turns.at(index);
    const hasNewState = turn.state !== TurnState.waiting && turn.state !== previous?.state;
    const hasNewQuestionState = turn.blocks.some((block, position) => {
      const earlier = previous?.blocks.at(position);
      return block.kind === BlockKind.question && block.state !== questionStateOf(earlier);
    });
    return hasNewState || hasNewQuestionState;
  });
}

/** The state of the question this block shows; undefined when there is no block, or another kind. */
function questionStateOf(block: TurnBlock | undefined): QuestionStateValue | undefined {
  let state: QuestionStateValue | undefined;
  if (block?.kind === BlockKind.question) {
    state = block.state;
  }
  return state;
}

/** How the last turn that started goes, for a screen reader; empty before the first one. */
export function announcementOf(view: ConversationView): string {
  let text = "";
  const last = shownTurns(view).findLast((turn) => turn.state !== TurnState.waiting);
  if (openQuestion(view) !== undefined) {
    text = "The agent asks a question.";
  } else if (last?.state === TurnState.running) {
    text = "The agent is answering.";
  } else if (last?.state === TurnState.completed) {
    text = "The answer is complete.";
  } else if (last?.state === TurnState.stopped) {
    text = "The turn is stopped.";
  } else if (last?.state === TurnState.failed) {
    text = `The turn failed: ${last.error ?? ""}`;
  }
  return text;
}
