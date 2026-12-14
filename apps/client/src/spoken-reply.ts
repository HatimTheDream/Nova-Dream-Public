import type { AssistantOperation, ConversationHistory } from '../../../packages/domain/assistant';

export type SpokenTurn = {
  conversationId: string;
  operationId: string;
  expires: number;
  listenAfter?: boolean;
};
export type FinishedReply = { turn: SpokenTurn; id: string; textHash: string };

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
  if (!operation || operation.state !== 'completed' || operation.cancelRequested) return;
  if (operation.nativeId && operation.nativeId !== history.nativeId) return;
  return history.messages.findLast(
    (message) =>
      message.role === 'assistant' &&
      !message.toolInfo &&
      (!message.source ||
        (message.source.nativeId === operation.nativeId &&
          message.source.nativeKey === operation.nativeKey &&
          message.source.connectionGeneration === operation.connectionGeneration)) &&
      (!message.delivery || message.delivery === 'completed') &&
      (message.authoredText ?? message.text).trim() &&
      (message.operationId
        ? message.operationId === operation.id
        : !!operation.nativeRunId && message.runId === operation.nativeRunId)
  );
}

/** A later turn or an edit during playback retires the microphone invitation.
 * Check again after device preparation, since it can finish asynchronously. */
export function canFollowReply(
  finished: FinishedReply,
  operations: AssistantOperation[],
  history?: ConversationHistory
) {
  const { turn, id, textHash } = finished;
  if (
    !turn.listenAfter ||
    turn.expires <= Date.now() ||
    !history ||
    history.inFlightRun ||
    history.activeRunIds?.length ||
    history.transcript?.bindingUnavailable ||
    history.transcript?.conflicts
  )
    return false;
  const reply = spokenReply(turn, operations, history);
  if (!reply || (reply.novaId ?? reply.id) !== id || reply.textHash !== textHash) return false;
  return history.messages.findLast((m) => m.role === 'user' || m.role === 'assistant') === reply;
}
