import type { IncomingMessage, ServerResponse } from "node:http";

import {
  type Attachment,
  ATTACHMENT_NAME_HEADER,
  AttachmentPath,
  AttachmentType,
  CorePath,
  HttpStatus,
} from "@jbwittner/shepod-common";
import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Head,
  HttpCode,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UseFilters,
} from "@nestjs/common";

import { pageHeaders } from "../attachments/attachment-headers.ts";
import { readAttachmentName } from "../attachments/attachment-name.ts";
import {
  AttachmentsService,
  AttachmentTooLargeError,
  UploadCutError,
} from "../attachments/attachments.service.ts";
import { conversationIdOf } from "./conversation-id.ts";
import { StoreUnavailableFilter } from "./store-unavailable.filter.ts";

/** Name of the file's id in the routes' paths. */
const ID_PARAMETER = "id";

/** The routes of one file. */
const FILE_ROUTE = AttachmentPath.attachment(`:${ID_PARAMETER}`);

/** The files of the messages, for the front end: send one, read it, and remove it while no message has it. */
@Controller()
@UseFilters(StoreUnavailableFilter)
export class AttachmentsController {
  readonly #attachments: AttachmentsService;

  /** A controller on these files. */
  constructor(attachments: AttachmentsService) {
    this.#attachments = attachments;
  }

  /**
   * Keeps the raw body as a file; 400 without its name, for another type of body or for one that is cut,
   * 413 over the largest size. Read here, behind the session, and by no parser before.
   */
  @Post(CorePath.attachments)
  @HttpCode(HttpStatus.created)
  async upload(
    @Req() request: IncomingMessage,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<Attachment> {
    const name = readAttachmentName(request.headers[ATTACHMENT_NAME_HEADER]);
    const isFile = request.headers["content-type"] === AttachmentType.other;
    const announcedSize = Number(request.headers["content-length"] ?? 0);
    let attachment: Attachment;
    try {
      if (name === undefined || !isFile) {
        throw new BadRequestException();
      }
      attachment = await this.#attachments.upload(name, request, announcedSize);
    } catch (error: unknown) {
      // Otherwise Node would read the rest of a refused body, to serve the next request behind it.
      response.setHeader("connection", "close");
      throw toHttpError(error);
    }
    return attachment;
  }

  /** Says whether the file is there, with the headers of its content; 404 when it is not. */
  @Head(FILE_ROUTE)
  async check(@Param(ID_PARAMETER) id: string, @Res() response: ServerResponse): Promise<void> {
    const attachment = await this.#attachments.find(conversationIdOf(id));
    if (attachment === undefined) {
      throw new NotFoundException();
    }
    response.writeHead(HttpStatus.ok, pageHeaders(attachment));
    response.end();
  }

  /** The content of the file, sent or not; 404 when there is none. */
  @Get(FILE_ROUTE)
  async read(@Param(ID_PARAMETER) id: string, @Res() response: ServerResponse): Promise<void> {
    const isFound = await this.#attachments.send(conversationIdOf(id), response);
    if (!isFound) {
      throw new NotFoundException();
    }
  }

  /** Removes a file; 404 when there is none, or when a message has it. */
  @Delete(FILE_ROUTE)
  @HttpCode(HttpStatus.noContent)
  async remove(@Param(ID_PARAMETER) id: string): Promise<void> {
    const isRemoved = await this.#attachments.remove(conversationIdOf(id));
    if (!isRemoved) {
      throw new NotFoundException();
    }
  }
}

/** The HTTP error for a file that is refused; any other error stays the same. */
function toHttpError(error: unknown): unknown {
  let httpError = error;
  if (error instanceof AttachmentTooLargeError) {
    httpError = new PayloadTooLargeException();
  } else if (error instanceof UploadCutError) {
    httpError = new BadRequestException();
  }
  return httpError;
}
