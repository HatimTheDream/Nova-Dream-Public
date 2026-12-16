import type { ConversationHistory } from '../../packages/domain/assistant.js';

// OpenClaw reports the latest prompt footprint separately from accumulated
// input/output activity. A retained page can refer to a previous session.
export function conversationUsage(
  info: Record<string, unknown>, key: string, nativeId: string,
): ConversationHistory['contextUsage'] {
  if (info.sessionId !== nativeId || (info.key !== undefined && info.key !== key)) return;
  const limit = info.contextTokens;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) return;
  const used = info.totalTokens;
  if (info.totalTokensFresh !== true || typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0)
    return { contextTokens: limit };
  return { contextTokens: limit, usedTokens: used };
}
