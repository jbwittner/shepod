import {
  type Conversation,
  type ConversationEvent,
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
} from "./conversation-view.ts";
import {
  answerQuestion,
  readConversation,
  ReadStatus,
  sendMessage,
  type SendResult,
  stopTurn,
} from "./conversations.ts";
import { requestedModel } from "./model-choice.ts";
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
};

/** The page before the first event. */
export const UNREAD_PAGE: ConversationPage = {
  view: EMPTY_VIEW,
  status: undefined,
  isNotFound: false,
  read: undefined,
  stopState: NO_STOP,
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
  onChange: (page: ConversationPage) => void;
  /** Called when the core took a message or a reply, which appears at the end of the conversation. */
  onTaken: () => void;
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

  /** A conversation that is not followed yet. */
  constructor(options: OpenConversationOptions) {
    this.options = options;
  }

  /** Follows the events until the returned function is called; what was sent before still settles. */
  follow(): () => void {
    const { id, fetcher, createSource, cancelFrame, workspace } = this.options;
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
   * Sends this text: the answer to the open question if there is one, or the next message, for the
   * model selected. Gives why it was refused, or undefined once it is taken. Never throws.
   */
  async send(text: string, selectedModel: string): Promise<string | undefined> {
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
      refusal = this.settle(await sendMessage(id, text, requestedModel(selectedModel), fetcher));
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

  /** Stops this turn, once; the page says so until the turn ends, or that the core did not accept. */
  async stop(turnId: string): Promise<void> {
    const { id, fetcher } = this.options;
    const stopping = askStop(this.page.stopState, turnId);
    if (stopping !== this.page.stopState) {
      this.change({ stopState: stopping });
      const isAccepted = await stopTurn(id, turnId, fetcher);
      this.change({ stopState: answerStop(this.page.stopState, turnId, isAccepted) });
    }
  }

  /** Adds this event to the view, which a replay from the first event leaves as it is. */
  private receive(event: ConversationEvent): void {
    const { requestFrame } = this.options;
    this.folded = applyEvent(this.folded, event);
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
