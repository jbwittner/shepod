/**
 * The name and message of what was thrown; an empty message when it gives none that can be read.
 * Only the name may be logged: the message may quote the conversation.
 */
export function describeError(error: unknown): { name: string; message: string } {
  const description = { name: typeof error as string, message: "" };
  try {
    if (error instanceof Error) {
      // Read as unknown: nothing makes an error's fields texts once running.
      const fields: { name: unknown; message: unknown } = error;
      const name = fields.name;
      if (typeof name === "string") {
        description.name = name;
      }
      const message = fields.message;
      if (typeof message === "string") {
        description.message = message;
      }
    }
  } catch {
    // Reading the error failed too: what was read so far describes it.
  }
  return description;
}
