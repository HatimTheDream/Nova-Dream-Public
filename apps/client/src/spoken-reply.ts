import type { AssistantOperation, ConversationHistory } from '../../../packages/domain/assistant';

export type SpokenTurn = { conversationId: string; operationId: string; expires: number };

/** Never read a partial, older or unrelated answer just because it arrived last. */
export function spokenReply(
  turn: SpokenTurn,
  operations: AssistantOperation[],
  history?: ConversationHistory
) {
  if (history?.conversationId !== turn.conversationId || history.hasNewer) return;
  const operation = operations.find(
    (op) => op.id === turn.operationId && op.conversationId === turn.conversationId
  );
  if (!operation || operation.state !== 'completed') return;
  return history.messages.findLast(
    (message) =>
      message.role === 'assistant' &&
      !message.toolInfo &&
      (message.authoredText ?? message.text).trim() &&
      (message.operationId
        ? message.operationId === operation.id
        : !!operation.nativeRunId && message.runId === operation.nativeRunId)
  );
}
