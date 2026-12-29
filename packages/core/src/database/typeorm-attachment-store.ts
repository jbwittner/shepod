import type { TurnAttachment } from "@jbwittner/shepod-common";
import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager, IsNull, LessThan } from "typeorm";

import {
  AttachmentStore,
  filesOfMessage,
  type FoundAttachment,
  type StoredFile,
} from "../attachments/attachment-store.ts";
import { StoreUnavailableError } from "../conversations/conversation-store.ts";
import { AttachmentEntity, ConversationEntity } from "./entities.ts";
import { errorCode } from "./error-code.ts";

/** Code of the calls made while the database is not connected. */
const NOT_CONNECTED_CODE = "not_connected";

/** Bytes read by one query: the driver holds them several times over, since it gets them as hexadecimal text. */
const PIECE_SIZE = 1024 * 1024;

/** The attached files in Postgres, bytes included. */
@Injectable()
export class TypeormAttachmentStore extends AttachmentStore {
  readonly #dataSource: DataSource;

  /** A store on this data source, usable while it is connected. */
  constructor(dataSource: DataSource) {
    super();
    this.#dataSource = dataSource;
  }

  /** Inserts the file, without a conversation. */
  create(attachment: TurnAttachment, content: Buffer): Promise<void> {
    return this.#whenConnected(async (manager) => {
      await manager.insert(AttachmentEntity, {
        ...attachment,
        conversationId: null,
        width: attachment.width ?? null,
        height: attachment.height ?? null,
        createdAt: new Date(),
        content,
      });
    });
  }

  /** The row of this file, without its bytes. */
  find(id: string): Promise<TurnAttachment | undefined> {
    return this.#whenConnected(async (manager) => {
      let attachment: TurnAttachment | undefined;
      const entity = await manager.findOneBy(AttachmentEntity, { id });
      if (entity !== null) {
        attachment = toAttachment(entity);
      }
      return attachment;
    });
  }

  /** The row of this file, with its bytes. */
  read(id: string): Promise<StoredFile | undefined> {
    return this.#whenConnected(async (manager) => {
      const entity = await manager.findOneBy(AttachmentEntity, { id });
      return readContent(manager, entity);
    });
  }

  /** The same, when the file is in a conversation of this agent. */
  readForAgent(id: string, agent: string): Promise<StoredFile | undefined> {
    return this.#whenConnected(async (manager) => {
      const entity = await manager
        .createQueryBuilder(AttachmentEntity, "attachment")
        .innerJoin(
          ConversationEntity,
          "conversation",
          "conversation.id = attachment.conversationId AND conversation.agent = :agent",
          { agent },
        )
        .where("attachment.id = :id", { id })
        .getOne();
      return readContent(manager, entity);
    });
  }

  /** Deletes this file unless a message has it; says whether it did. */
  deleteUnsent(id: string): Promise<boolean> {
    return this.#whenConnected(async (manager) => {
      const unsent = { id, conversationId: IsNull() };
      const { affected } = await manager.delete(AttachmentEntity, unsent);
      return affected === 1;
    });
  }

  /** Deletes the older files that no message has; gives their number. */
  deleteUnsentBefore(date: Date): Promise<number> {
    return this.#whenConnected(async (manager) => {
      const unsent = { conversationId: IsNull(), createdAt: LessThan(date) };
      const { affected } = await manager.delete(AttachmentEntity, unsent);
      return affected ?? 0;
    });
  }

  /** Runs this work, or rejects with a code only, since an error quotes the query. */
  async #whenConnected<Result>(work: (manager: EntityManager) => Promise<Result>): Promise<Result> {
    if (!this.#dataSource.isInitialized) {
      throw new StoreUnavailableError(NOT_CONNECTED_CODE, false);
    }
    let result: Result;
    try {
      result = await work(this.#dataSource.manager);
    } catch (error: unknown) {
      throw new StoreUnavailableError(errorCode(error), true);
    }
    return result;
  }
}

/**
 * Gives these files to a conversation, in the transaction of the message that names them, and describes
 * them in its order. Throws AttachmentsRefusedError when the message cannot have them.
 */
export async function attachToConversation(
  manager: EntityManager,
  conversationId: string,
  ids: string[],
): Promise<TurnAttachment[]> {
  // Locked: neither another message nor a deletion may take them meanwhile.
  const entities = await manager
    .createQueryBuilder(AttachmentEntity, "attachment")
    .where("attachment.id IN (:...ids)", { ids })
    .orderBy("attachment.id")
    .setLock("pessimistic_write")
    .getMany();
  const found = entities.map((entity): FoundAttachment => ({
    attachment: toAttachment(entity),
    conversationId: entity.conversationId,
  }));
  const files = filesOfMessage(ids, found, conversationId);
  await manager.update(AttachmentEntity, ids, { conversationId });
  return files;
}

/** The description of a stored file. */
function toAttachment(entity: AttachmentEntity): TurnAttachment {
  const { id, name, mediaType, size, digest, width, height } = entity;
  const attachment: TurnAttachment = { id, name, mediaType, size, digest };
  if (width !== null && height !== null) {
    attachment.width = width;
    attachment.height = height;
  }
  return attachment;
}

/** This file with its content, read piece by piece; undefined when there is none, or no longer. */
async function readContent(
  manager: EntityManager,
  entity: AttachmentEntity | null,
): Promise<StoredFile | undefined> {
  let file: StoredFile | undefined;
  if (entity !== null) {
    const content = Buffer.alloc(entity.size);
    let isThere = true;
    for (let start = 0; isThere && start < entity.size; start += PIECE_SIZE) {
      const row = await manager
        .createQueryBuilder(AttachmentEntity, "attachment")
        // Postgres counts the bytes from 1.
        .select("substring(attachment.content from :from for :length)", "piece")
        .where("attachment.id = :id", { id: entity.id })
        .setParameters({ from: start + 1, length: PIECE_SIZE })
        .getRawOne<{ piece: Buffer }>();
      row?.piece.copy(content, start);
      isThere = row !== undefined;
    }
    if (isThere) {
      file = { attachment: toAttachment(entity), content };
    }
  }
  return file;
}
