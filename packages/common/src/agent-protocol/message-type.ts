/** Types of the messages exchanged on the agents' WebSocket. */
export const MessageType = {
  hello: "hello",
  welcome: "welcome",
  configuration: "configuration",
  turnStart: "turn_start",
  turnStop: "turn_stop",
  turnEvent: "turn_event",
  turnAck: "turn_ack",
  agentUpdate: "agent_update",
  questionAnswer: "question_answer",
  changesRequest: "changes_request",
  changesAnswer: "changes_answer",
  quotaUpdate: "quota_update",
  lossRequest: "loss_request",
  lossAnswer: "loss_answer",
  conversationDelete: "conversation_delete",
  conversationDeleted: "conversation_deleted",
} as const;
