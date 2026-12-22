import { ConversationSchema } from "@jbwittner/shepod-common";
import { BadRequestException } from "@nestjs/common";

/** The conversation's id of a path, in the lower case its followers and its work are known by; 400 unless a UUID. */
export function conversationIdOf(value: string): string {
  const id = ConversationSchema.shape.id.safeParse(value);
  if (!id.success) {
    throw new BadRequestException();
  }
  return id.data.toLowerCase();
}
