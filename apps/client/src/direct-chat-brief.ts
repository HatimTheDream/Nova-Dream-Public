import type { Conversation, ConversationHistory } from '../../../packages/domain/assistant';

export type DirectBrief = {
  messageId: string;
  operationId: string;
  requestId: string;
  textHash: string;
  text: string;
};

/** A native message can contain an envelope with private agent instructions.
 * Only Nova's captured input or an operation projection is owner writing. */
export function directBriefChoices(
  conversation: Conversation,
  history: ConversationHistory | undefined,
  epoch: string
) {
  const choices: DirectBrief[] = [];
  if (
    !conversation.directAgent ||
    !conversation.nativeId ||
    conversation.archived ||
    conversation.deleted ||
    conversation.state !== 'ready' ||
    conversation.nativeRestorePending ||
    history?.conversationId !== conversation.id ||
    history.nativeId !== conversation.nativeId ||
    history.transcript?.conflicts ||
    history.transcript?.bindingUnavailable
  )
    return choices;

  for (let index = history.messages.length - 1; index >= 0; index--) {
    const message = history.messages[index],
      author = message.author;
    if (
      message.role !== 'user' ||
      author?.role !== 'user' ||
      author.conversationId !== conversation.id ||
      author.epoch !== epoch ||
      !message.operationId ||
      author.operationId !== message.operationId ||
      !author.requestId ||
      !message.id ||
      !message.textHash ||
      (message.source && message.source.nativeId !== conversation.nativeId) ||
      (message.source?.connectionGeneration !== undefined &&
        message.source.connectionGeneration !== conversation.connectionGeneration) ||
      (message.source?.nativeKey !== undefined && message.source.nativeKey !== conversation.nativeKey) ||
      (message.delivery && message.delivery !== 'completed')
    )
      continue;
    const text =
      message.authoredText ??
      (message.source?.kind === 'operation' && message.delivery === 'completed' ? message.text : undefined);
    if (typeof text !== 'string' || text.length > 20_000 || !text.trim()) continue;
    choices.push({
      messageId: message.novaId ?? message.id,
      operationId: message.operationId,
      requestId: author.requestId,
      textHash: message.textHash,
      text,
    });
  }
  return choices;
}

export function matchesDirectBrief(choices: DirectBrief[], selected: DirectBrief) {
  const matches = choices.filter((choice) => choice.messageId === selected.messageId);
  return (
    matches.length === 1 &&
    matches[0].operationId === selected.operationId &&
    matches[0].requestId === selected.requestId &&
    matches[0].textHash === selected.textHash &&
    matches[0].text === selected.text
  );
}
