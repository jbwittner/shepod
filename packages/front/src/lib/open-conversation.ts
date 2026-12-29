import {
  type Attachment,
  type Conversation,
  type ConversationEvent,
  ConversationEventKind,
  type QuestionReply,
  ReplyKind,
} from "@jbwittner/shepod-common";

import { answerProblem, settleAnswer } from "./answer-state.ts";
import {
  openStream,
  type StreamSource,
  StreamStatus,
  type StreamStatusValue,
} from "./conversation-stream.ts";
import {
  applyEvent,
  type ConversationView,
  EMPTY_VIEW,
  isTurnChanged,
  openQuestion,
  TurnState,
  type TurnView,
} from "./conversation-view.ts";
import {
  answerQuestion,
  CancelFailure,
  cancelMessage,
  readConversation,
  ReadStatus,
  sendMessage,
  type SendResult,
  StopAnswer,
  stopTurn,
} from "./conversations.ts";
import type { DraftMessage } from "./draft-message.ts";
import { requestedModel } from "./model-choice.ts";
import type { MessageCancel, PendingCancels } from "./pending-cancels.ts";
import type { Fetcher } from "./session.ts";
import { answerStop, askStop, NO_STOP, type StopState } from "./stop-state.ts";
import type { Workspace } from "./workspace.ts";

/** What the page of a conversation shows. */
export type ConversationPage = {
  /** The events shown; replaced as a whole, at most once per frame. */
  view: ConversationView;
  /** Undefined until the stream opened or failed once. */
  status: StreamStatusValue | undefined;
  /** Whether the core knows no conversation at this address. */
  isNotFound: boolean;
  /** The conversation itself, read only when the lists do not hold it. */
  read: Conversation | undefined;
  stopState: StopState;
  /** The messages whose cancel is on its way, or accepted and not received yet. */
  cancels: MessageCancel[];
  /** Why the core did not cancel the last message; undefined when there is nothing to say. */
  cancelRefusal: string | undefined;
};

/** The page before the first event. */
export const UNREAD_PAGE: ConversationPage = {
  view: EMPTY_VIEW,
  status: undefined,
  isNotFound: false,
  read: undefined,
  stopState: NO_STOP,
  cancels: [],
  cancelRefusal: undefined,
};

/** What an open conversation needs, and whom it tells what to show. */
export type OpenConversationOptions = {
  id: string;
  fetcher: Fetcher;
  createSource: (path: string) => StreamSource;
  /** Calls back before the next drawing of the page; gives the number that cancelFrame takes. */
  requestFrame: (show: () => void) => number;
  cancelFrame: (frame: number) => void;
  workspace: Workspace;
  /** The cancels and the stops of this tab, which outlive this page. */
  cancels: PendingCancels;
  onChange: (page: ConversationPage) => void;
  /** Called when the core took a message or a reply, which appears at the end of the conversation. */
  onTaken: () => void;
  /** Called with a message once its edit or a stop has cancelled it, even after the page left. */
  onTakenBack: (message: DraftMessage, isFromStop: boolean) => void;
};

/** The conversation of this id in the list, or else the one read apart; undefined until it is known. */
export function shownConversation(
  id: string,
  conversations: Conversation[],
  read: Conversation | undefined,
): Conversation | undefined {
  return conversations.find((one) => one.id === id) ?? read;
}

/** Follows a conversation, sends to it and stops its turns, whatever the order of the answers. */
export class OpenConversation {
  private readonly options: OpenConversationOptions;
  private page: ConversationPage = UNREAD_PAGE;
  /** The view with the events that came since the last frame. */
  private folded: ConversationView = EMPTY_VIEW;
  /** The frame that will show them; undefined while none is asked for. */
  private frame: number | undefined;
  /** The question whose answer is on its way, or taken; undefined before one and after a refusal. */
  private answeredId: string | undefined;
  /** The message that cancelRefusal is about. */
  private refusedId: string | undefined;
  /** Whether nothing says if that message is cancelled: the user is told to try again. */
  private isRefusalUnclear = false;

  /** A conversation that is not followed yet. */
  constructor(options: OpenConversationOptions) {
    this.options = options;
  }

  /** Follows the events until the returned function is called; what was sent before still settles. */
  follow(): () => void {
    const { id, fetcher, createSource, cancelFrame, workspace, cancels } = this.options;
    const showCancels = (): void => {
      this.change({ cancels: cancels.awaited(id) });
    };
    const stopFollowingCancels = cancels.follow(showCancels);
    // This conversation may have been left and opened again before the answer.
    showCancels();
    const closeStream = openStream(id, {
      createSource,
      fetcher,
      onEvent: (event) => {
        this.receive(event);
      },
      onStatus: (status) => {
        this.showStatus(status);
      },
      onSignedOut: () => {
        void workspace.leave();
      },
      onNotFound: () => {
        this.change({ isNotFound: true });
      },
    });
    return () => {
      closeStream();
      stopFollowingCancels();
      if (this.frame !== undefined) {
        cancelFrame(this.frame);
      }
    };
  }

  /**
   * Reads the conversation itself, for its title and its agent, when the stream is open and the lists,
   * which only hold the latest ones, do not have it. Never throws.
   */
  async readUnlisted(): Promise<void> {
    const { id, fetcher, workspace } = this.options;
    // Read first and always, so that an effect of the page that calls this follows the lists.
    const isListed = workspace.conversations.some((one) => one.id === id);
    const { status, read } = this.page;
    if (status === StreamStatus.open && !isListed && read === undefined) {
      const found = await readConversation(id, fetcher);
      if (found.status === ReadStatus.found) {
        this.change({ read: found.conversation });
      }
    }
  }

  /**
   * Sends this text: the answer to the open question if there is one, without the files, or the next
   * message with them, for the model selected. Gives why it was refused, or undefined once it is taken. Never throws.
   */
  async send(
    text: string,
    selectedModel: string,
    attachments: Attachment[] = [],
  ): Promise<string | undefined> {
    const { id, fetcher, workspace } = this.options;
    const { view, read } = this.page;
    const conversation = shownConversation(id, workspace.conversations, read);
    let refusal: string | undefined;
    if (openQuestion(view) !== undefined) {
      refusal = await this.answer({ kind: ReplyKind.message, text });
    } else if (conversation === undefined || workspace.agents === undefined) {
      // Its model is not known yet: the message would go to the agent's default.
      refusal = "The conversation is still loading. Try again in a moment.";
    } else {
      const model = requestedModel(selectedModel);
      refusal = this.settle(await sendMessage(id, text, model, fetcher, attachments));
    }
    return refusal;
  }

  /** Answers the open question, once; gives why the reply was refused, or undefined once it is taken. */
  async answer(reply: QuestionReply): Promise<string | undefined> {
    const { id, fetcher } = this.options;
    const asked = openQuestion(this.page.view);
    let refusal = answerProblem(asked?.block.questionId, this.answeredId);
    if (asked !== undefined && refusal === undefined) {
      const { turnId, block } = asked;
      const { questionId } = block;
      this.answeredId = questionId;
      const result = await answerQuestion(id, { turnId, questionId, reply }, fetcher);
      this.answeredId = settleAnswer(this.answeredId, questionId, result.ok);
      refusal = this.settle(result);
    }
    return refusal;
  }

  /**
   * Stops this turn, once; the page says so until the turn ends, or that the core did not accept. The
   * texts of the messages that the stop cancels are given back as their events come.
   */
  async stop(turnId: string): Promise<void> {
    const { id, fetcher, cancels } = this.options;
    const stopping = askStop(this.page.stopState, turnId);
    if (stopping !== this.page.stopState) {
      this.change({ stopState: stopping });
      const asked = cancels.askStop(turnId, this.folded.lastNumber);
      const answer = await stopTurn(id, turnId, fetcher);
      if (answer === StopAnswer.denied) {
        cancels.denyStop(asked);
      }
      const isAccepted = answer === StopAnswer.accepted;
      this.change({ stopState: answerStop(this.page.stopState, turnId, isAccepted) });
    }
  }

  /** Cancels this message before it starts, once; the page says why when the core does not. */
  async cancel(turnId: string): Promise<void> {
    await this.askCancel(turnId, false);
  }

  /** Cancels this message as cancel does, and gives its text back once the core has confirmed. */
  async edit(turnId: string): Promise<void> {
    await this.askCancel(turnId, true);
  }

  /** Asks the core for this cancel, unless one is on its way or accepted for the same message. */
  private async askCancel(turnId: string, isEdit: boolean): Promise<void> {
    const { id, fetcher, cancels } = this.options;
    const asked = cancels.ask(id, turnId, isEdit);
    if (asked !== undefined) {
      this.change({ cancelRefusal: undefined });
      const result = await cancelMessage(id, turnId, fetcher);
      if (result.ok) {
        const isTextDue = cancels.confirm(asked);
        if (isTextDue) {
          this.giveBack(turnId, false);
        }
      } else {
        cancels.refuse(asked, result.failure);
        const isUnclear = result.failure === CancelFailure.unclear;
        const state = this.receivedTurn(turnId)?.state;
        // A lost answer, or a cancel of another tab: the message is gone, as it was asked.
        const isGone = state === TurnState.cancelled;
        // There is nothing to try again once it has started.
        const isOutdated = isUnclear && state !== TurnState.waiting;
        if (!isGone && !isOutdated) {
          this.refusedId = turnId;
          this.isRefusalUnclear = isUnclear;
          this.change({ cancelRefusal: result.message });
        }
      }
    }
  }

  /** Gives back this message, with its files, which a stop or its edit has cancelled. */
  private giveBack(turnId: string, isFromStop: boolean): void {
    const turn = this.receivedTurn(turnId);
    if (turn !== undefined) {
      const message: DraftMessage = { text: turn.message };
      if (turn.attachments !== undefined) {
        message.attachments = turn.attachments;
      }
      this.options.onTakenBack(message, isFromStop);
    }
  }

  /** This turn with every event received, even those not shown yet; undefined when it is unknown. */
  private receivedTurn(turnId: string): TurnView | undefined {
    return this.folded.turns.find((turn) => turn.turnId === turnId);
  }

  /** Takes the refusal of a cancel away once its turn is over, or as soon as it starts when it was unclear. */
  private clearOldRefusal(turnId: string): void {
    const state = this.receivedTurn(turnId)?.state;
    const isWaiting = state === TurnState.waiting;
    const isStillTrue = isWaiting || (state === TurnState.running && !this.isRefusalUnclear);
    if (!isStillTrue && turnId === this.refusedId) {
      this.refusedId = undefined;
      this.change({ cancelRefusal: undefined });
    }
  }

  /** Adds this event to the view, which a replay from the first event leaves as it is. */
  private receive(event: ConversationEvent): void {
    const { requestFrame } = this.options;
    const isNew = event.number > this.folded.lastNumber;
    this.folded = applyEvent(this.folded, event);
    if (isNew) {
      // Not at the next frame, which a hidden tab does not draw.
      const isTextDue = this.options.cancels.receive(event);
      if (isTextDue) {
        const isFromStop =
          event.kind === ConversationEventKind.turnCancelled && event.stopOf !== undefined;
        this.giveBack(event.turnId, isFromStop);
      }
      this.clearOldRefusal(event.turnId);
    }
    if (this.folded !== this.page.view && this.frame === undefined) {
      this.frame = requestFrame(() => {
        this.show();
      });
    }
  }

  /**
   * Shows the events received since the last frame, and reads the lists again when a turn or a
   * question began or ended.
   */
  private show(): void {
    this.frame = undefined;
    const areListsStale = isTurnChanged(this.page.view, this.folded);
    this.change({ view: this.folded });
    if (areListsStale) {
      void this.options.workspace.refresh();
    }
  }

  /** Shows how the stream goes. */
  private showStatus(status: StreamStatusValue): void {
    const isNews = status !== this.page.status;
    if (isNews) {
      this.change({ status });
      // The core went away or came back: the header and the sidebar say so too.
      void this.options.workspace.refresh();
      void this.readUnlisted();
    }
  }

  /** Says that what was sent is taken, and reads the lists again; gives why it was refused if it was. */
  private settle(result: SendResult<undefined>): string | undefined {
    const { onTaken, workspace } = this.options;
    let refusal: string | undefined;
    if (result.ok) {
      onTaken();
      void workspace.refresh();
    } else {
      refusal = result.message;
    }
    return refusal;
  }

  /** Changes these parts of the page. */
  private change(parts: Partial<ConversationPage>): void {
    this.page = { ...this.page, ...parts };
    this.options.onChange(this.page);
  }
}
