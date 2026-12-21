import { log } from "./log.ts";

/**
 * Nest's own messages as JSON lines, for the core and the agent: Nest's context becomes a field.
 * It matches Nest's LoggerService by shape, so that this package needs no Nest dependency.
 */
export class JsonLogger {
  /** Writes an information line. */
  log(message: unknown, context?: string): void {
    log("info", String(message), contextField(context));
  }

  /** Writes an error line, with the stack Nest gives when it has one. */
  error(message: unknown, stack?: string, context?: string): void {
    log("error", String(message), { ...contextField(context), ...stackField(stack) });
  }

  /** Writes a warning line. */
  warn(message: unknown, context?: string): void {
    log("warn", String(message), contextField(context));
  }
}

/** The context field of a line; empty when Nest gives none. */
function contextField(context: string | undefined): Record<string, string> {
  let field: Record<string, string> = {};
  if (context !== undefined) {
    field = { context };
  }
  return field;
}

/** The stack field of an error line; empty when Nest gives none. */
function stackField(stack: string | undefined): Record<string, string> {
  let field: Record<string, string> = {};
  if (stack !== undefined) {
    field = { stack };
  }
  return field;
}
