import type { AssistantOperation, ConversationHistory } from '../../../packages/domain/assistant';

type ReplyOrigin = Pick<AssistantOperation, 'nativeId' | 'nativeKey' | 'connectionGeneration' | 'nativeRunId'>;

export type SpokenTurn = {
  conversationId: string;
  operationId: string;
  origin?: ReplyOrigin;
  expires: number;
  listenAfter?: boolean;
};
export type FinishedReply = { turn: SpokenTurn; id: string; textHash: string; content?: string };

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
  const { origin } = turn;
  if (origin && (origin.nativeId !== operation.nativeId || origin.nativeKey !== operation.nativeKey ||
    origin.connectionGeneration !== operation.connectionGeneration ||
    (origin.nativeRunId && origin.nativeRunId !== operation.nativeRunId))) return;
  if (history.transcript?.bindingUnavailable || history.transcript?.conflicts) return;
  if (operation.nativeId && operation.nativeId !== history.nativeId) return;
  return history.messages.findLast(
    (message) =>
      message.role === 'assistant' &&
      !message.toolInfo &&
      (!message.source ||
        (message.source.nativeId === operation.nativeId &&
          message.source.nativeKey === operation.nativeKey &&
          message.source.connectionGeneration === operation.connectionGeneration)) &&
      // A saved native entry can still contain a partial result after the
      // operation completes. Wait for the final history observation.
      (message.delivery === 'completed' ||
        (!message.delivery && !(history.transcript && message.source?.kind === 'native'))) &&
      (message.authoredText ?? message.text).trim() &&
      (!message.runId || !operation.nativeRunId || message.runId === operation.nativeRunId) &&
      (message.operationId
        ? message.operationId === operation.id
        : !!operation.nativeRunId && message.runId === operation.nativeRunId)
  );
}

/** A completed operation can outlive a refresh of the saved transcript. */
export function unchangedReply(
  finished: FinishedReply,
  operations: AssistantOperation[],
  history?: ConversationHistory
) {
  const reply = spokenReply(finished.turn, operations, history);
  if (!reply || (reply.novaId ?? reply.id) !== finished.id || reply.textHash !== finished.textHash) return;
  if (finished.content !== undefined && (reply.authoredText ?? reply.text) !== finished.content) return;
  return reply;
}

/** A later turn or an edit during playback retires the microphone invitation.
 * Check again after device preparation, since it can finish asynchronously. */
export function canFollowReply(
  finished: FinishedReply,
  operations: AssistantOperation[],
  history?: ConversationHistory
) {
  const { turn } = finished;
  if (
    !turn.listenAfter ||
    turn.expires <= Date.now() ||
    !history ||
    history.inFlightRun ||
    history.activeRunIds?.length
  )
    return false;
  const reply = unchangedReply(finished, operations, history);
  if (!reply) return false;
  return history.messages.findLast((m) => m.role === 'user' || m.role === 'assistant') === reply;
}
