import {
  ChangedFileNameSchema,
  type Changes,
  ConversationPath,
  type FileDiff,
  type Loss,
  PATH_PARAMETER,
  REPOSITORY_PARAMETER,
} from "@jbwittner/shepod-common";
import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  UseFilters,
} from "@nestjs/common";

import { AgentChanges, ChangesRefusedError } from "../agents/agent-changes.ts";
import { ConversationsService } from "../conversations/conversations.service.ts";
import { conversationIdOf } from "./conversation-id.ts";
import { StoreUnavailableFilter } from "./store-unavailable.filter.ts";

/** Name of the conversation's id in the routes' paths. */
const ID_PARAMETER = "id";

/** The conversation's id as a route pattern writes it. */
const ID_PATTERN = `:${ID_PARAMETER}`;

/** What the folder of a conversation holds, read by its agent at each request. */
@Controller()
@UseFilters(StoreUnavailableFilter)
export class ChangesController {
  readonly #conversations: ConversationsService;
  readonly #changes: AgentChanges;

  /** A controller on these conversations, which asks their agents. */
  constructor(conversations: ConversationsService, changes: AgentChanges) {
    this.#conversations = conversations;
    this.#changes = changes;
  }

  /** The changed files; 404 for an unknown conversation, 409 when the agent cannot say. */
  @Get(ConversationPath.changes(ID_PATTERN))
  async list(@Param(ID_PARAMETER) id: string): Promise<Changes> {
    const conversationId = conversationIdOf(id);
    const agent = await this.#agentOf(conversationId);
    return orConflict(this.#changes.list(agent, conversationId));
  }

  /** The diff of the file in the query; 400 without one, 404 and 409 as for the list. */
  @Get(ConversationPath.diff(ID_PATTERN))
  async diff(
    @Param(ID_PARAMETER) id: string,
    @Query(REPOSITORY_PARAMETER) repository: unknown,
    @Query(PATH_PARAMETER) path: unknown,
  ): Promise<FileDiff> {
    const conversationId = conversationIdOf(id);
    const file = ChangedFileNameSchema.safeParse({ repository, path });
    if (!file.success) {
      throw new BadRequestException();
    }
    const agent = await this.#agentOf(conversationId);
    return orConflict(this.#changes.diff(agent, conversationId, file.data));
  }

  /** What the deletion of the conversation would lose; 404 and 409 as for the list. */
  @Get(ConversationPath.loss(ID_PATTERN))
  async loss(@Param(ID_PARAMETER) id: string): Promise<Loss> {
    const conversationId = conversationIdOf(id);
    const agent = await this.#agentOf(conversationId);
    return orConflict(this.#changes.loss(agent, conversationId));
  }

  /** The agent of this conversation; 404 when there is no such conversation. */
  async #agentOf(conversationId: string): Promise<string> {
    const conversation = await this.#conversations.find(conversationId);
    if (conversation === undefined) {
      throw new NotFoundException();
    }
    return conversation.agent;
  }
}

/** What the agent answers; a refusal becomes a 409 that holds its reason. */
async function orConflict<Answer>(answer: Promise<Answer>): Promise<Answer> {
  let value: Answer;
  try {
    value = await answer;
  } catch (error: unknown) {
    let httpError = error;
    if (error instanceof ChangesRefusedError) {
      httpError = new ConflictException(error.reason);
    }
    throw httpError;
  }
  return value;
}
