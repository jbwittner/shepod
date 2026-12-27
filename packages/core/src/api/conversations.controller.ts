import {
  AnswerRequestSchema,
  CancelTurnRequestSchema,
  type CommandDetails,
  type Conversation,
  type ConversationList,
  ConversationPath,
  CorePath,
  HttpStatus,
  NewConversationRequestSchema,
  NewTurnRequestSchema,
  StopTurnRequestSchema,
} from "@jbwittner/shepod-common";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseFilters,
} from "@nestjs/common";

import { AGENT_REGISTRY } from "../agents/registry.ts";
import {
  ConversationsService,
  InvalidAnswerError,
  TurnRefusedError,
  UnknownConversationError,
} from "../conversations/conversations.service.ts";
import { conversationIdOf } from "./conversation-id.ts";
import { eventNumberOf } from "./event-number.ts";
import { StoreUnavailableFilter } from "./store-unavailable.filter.ts";

/** Name of the conversation's id in the routes' paths. */
const ID_PARAMETER = "id";

/** The conversation's id as a route pattern writes it. */
const ID_PATTERN = `:${ID_PARAMETER}`;

/** Name of the number of a command's first event in the path of its details. */
const NUMBER_PARAMETER = "number";

/** What the conversations' routes need from the registry. */
export type KnownAgents = { knownAgents(): string[] };

/** The conversations of the front end: list, start, read, read a command, send or cancel a message, stop a turn, answer a question. */
@Controller()
@UseFilters(StoreUnavailableFilter)
export class ConversationsController {
  readonly #conversations: ConversationsService;
  readonly #agents: KnownAgents;

  /** A controller on these conversations, with these agents. */
  constructor(conversations: ConversationsService, @Inject(AGENT_REGISTRY) agents: KnownAgents) {
    this.#conversations = conversations;
    this.#agents = agents;
  }

  /** The most recently active conversations, newest first. */
  @Get(CorePath.conversations)
  async list(): Promise<ConversationList> {
    return { conversations: await this.#conversations.list() };
  }

  /** Starts a conversation; 400 for another body, 404 for an unknown agent, 409 if it cannot take the message. */
  @Post(CorePath.conversations)
  @HttpCode(HttpStatus.created)
  async create(@Body() body: unknown): Promise<Conversation> {
    const request = NewConversationRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    const { agent, text, model } = request.data;
    if (!this.#agents.knownAgents().includes(agent)) {
      throw new NotFoundException();
    }
    let conversation: Conversation;
    try {
      conversation = await this.#conversations.create(agent, text, model);
    } catch (error: unknown) {
      throw toHttpError(error);
    }
    return conversation;
  }

  /** The conversation with this id; 404 when there is none. */
  @Get(ConversationPath.conversation(ID_PATTERN))
  async read(@Param(ID_PARAMETER) id: string): Promise<Conversation> {
    const conversation = await this.#conversations.find(conversationIdOf(id));
    if (conversation === undefined) {
      throw new NotFoundException();
    }
    return conversation;
  }

  /** What was kept of the command that starts with this event; 404 when it starts none. */
  @Get(ConversationPath.command(ID_PATTERN, `:${NUMBER_PARAMETER}`))
  async readCommand(
    @Param(ID_PARAMETER) id: string,
    @Param(NUMBER_PARAMETER) number: string,
  ): Promise<CommandDetails> {
    const details = await this.#conversations.commandDetails(
      conversationIdOf(id),
      eventNumberOf(number),
    );
    if (details === undefined) {
      throw new NotFoundException();
    }
    return details;
  }

  /** Sends a message, which waits for its turn; 404 for an unknown conversation, 409 if the agent cannot take it. */
  @Post(ConversationPath.turns(ID_PATTERN))
  @HttpCode(HttpStatus.accepted)
  async addTurn(@Param(ID_PARAMETER) id: string, @Body() body: unknown): Promise<void> {
    const conversationId = conversationIdOf(id);
    const request = NewTurnRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    try {
      await this.#conversations.addTurn(conversationId, request.data.text, request.data.model);
    } catch (error: unknown) {
      throw toHttpError(error);
    }
  }

  /** Stops this turn if it is the one running; 202 either way, 404 for an unknown conversation. */
  @Post(ConversationPath.stop(ID_PATTERN))
  @HttpCode(HttpStatus.accepted)
  async stop(@Param(ID_PARAMETER) id: string, @Body() body: unknown): Promise<void> {
    const conversationId = conversationIdOf(id);
    const request = StopTurnRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    try {
      await this.#conversations.stop(conversationId, request.data.turnId.toLowerCase());
    } catch (error: unknown) {
      throw toHttpError(error);
    }
  }

  /** Cancels a message that waits; 404 for an unknown conversation, 409 when it no longer waits. */
  @Post(ConversationPath.cancel(ID_PATTERN))
  @HttpCode(HttpStatus.noContent)
  async cancel(@Param(ID_PARAMETER) id: string, @Body() body: unknown): Promise<void> {
    const conversationId = conversationIdOf(id);
    const request = CancelTurnRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    try {
      await this.#conversations.cancel(conversationId, request.data.turnId.toLowerCase());
    } catch (error: unknown) {
      throw toHttpError(error);
    }
  }

  /** Answers the open question of this turn; 202 once the agent took it, 409 if it no longer waits for it. */
  @Post(ConversationPath.answer(ID_PATTERN))
  @HttpCode(HttpStatus.accepted)
  async answer(@Param(ID_PARAMETER) id: string, @Body() body: unknown): Promise<void> {
    const conversationId = conversationIdOf(id);
    const request = AnswerRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    const { turnId, questionId, reply } = request.data;
    try {
      await this.#conversations.answer(conversationId, {
        turnId: turnId.toLowerCase(),
        questionId: questionId.toLowerCase(),
        reply,
      });
    } catch (error: unknown) {
      throw toHttpError(error);
    }
  }
}

/** The HTTP error for a refusal of the conversations' rules; any other error stays the same. */
function toHttpError(error: unknown): unknown {
  let httpError = error;
  if (error instanceof TurnRefusedError) {
    httpError = new ConflictException(error.reason);
  } else if (error instanceof UnknownConversationError) {
    httpError = new NotFoundException();
  } else if (error instanceof InvalidAnswerError) {
    httpError = new BadRequestException();
  }
  return httpError;
}
