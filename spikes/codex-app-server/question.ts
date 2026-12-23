/** What is known of a question once its turn has ended. */
export type AnsweredTurn = {
  /** Whether the answer reached the turn, and not only whether it was sent. */
  isAnswered: boolean;
  /** Codex's own status for the end of the turn. */
  status: string;
  /** The answer, in lower case. */
  choice: string;
  /** What the model wrote in the file that must hold the answer. */
  written: string;
};

/** The status of a turn that went to its end. */
const COMPLETED = "completed";

/**
 * Tells whether the turn received the answer, went to its end and wrote that answer, alone. Capitals
 * and the newline at the end do not count.
 */
export function hasFollowedAnswer(turn: AnsweredTurn): boolean {
  const isWritten = turn.written.trim().toLowerCase() === turn.choice;
  return turn.isAnswered && turn.status === COMPLETED && isWritten;
}
