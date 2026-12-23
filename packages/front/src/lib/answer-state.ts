/** Why nothing is sent while the question already has an answer that the core has not refused. */
const ALREADY_ANSWERED_MESSAGE = "Your answer is already on its way.";

/** Why nothing is sent once the question is closed, in the words of the core. */
const CLOSED_MESSAGE = "The agent no longer waits for this answer.";

/**
 * Why no answer can be sent now, given the open question and the last one answered; undefined when
 * it can. The card and the message bar share it, so that a question gets one answer at a time.
 */
export function answerProblem(
  openId: string | undefined,
  answeredId: string | undefined,
): string | undefined {
  let problem: string | undefined;
  if (openId === undefined) {
    problem = CLOSED_MESSAGE;
  } else if (openId === answeredId) {
    problem = ALREADY_ANSWERED_MESSAGE;
  }
  return problem;
}

/**
 * The question answered, once the core settled the answer to this one: none after a refusal, so that
 * the user can answer again. A late refusal, about an earlier question, changes nothing.
 */
export function settleAnswer(
  answeredId: string | undefined,
  questionId: string,
  isAccepted: boolean,
): string | undefined {
  let next = answeredId;
  if (answeredId === questionId && !isAccepted) {
    next = undefined;
  }
  return next;
}
