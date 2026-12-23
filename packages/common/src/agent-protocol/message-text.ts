import { z } from "zod";

/** Longest message a user writes. */
export const MESSAGE_TEXT_MAX_LENGTH = 20_000;

/** A user's message: kept as written, but it must hold more than spaces. */
export const MessageTextSchema = z.string().max(MESSAGE_TEXT_MAX_LENGTH).regex(/\S/);
