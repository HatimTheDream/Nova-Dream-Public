import type { Conversation, ConversationHistory } from '../../../packages/domain/assistant';
import type { ChatGptAccountStatus } from '../../../packages/domain/sign-in';
import { accountOrder, remainingAllowance } from './chatgpt-account-controls';

// The messages can be retained while the server supplies fresh usage separately.
// Only an accepted read may issue this key. Never restore it from browser storage.
export function contextReadKey(chat?: Conversation, history?: ConversationHistory, generation?: string) {
  if (!generation || chat?.connectionGeneration !== generation || !history?.contextUsage ||
    (history.retained && !history.transcript) || !contextMeter(chat, history)) return;
  return JSON.stringify([generation, chat.id, chat.nativeKey, chat.nativeId, chat.model,
    history.contextUsage.contextTokens, history.contextUsage.usedTokens]);
}

export function contextMeter(conversation?: Conversation, history?: ConversationHistory, live = true) {
  const limit = history?.contextUsage?.contextTokens;
  if (!live || !conversation?.nativeId || history?.conversationId !== conversation.id ||
    history.nativeId !== conversation.nativeId || history.transcript?.bindingUnavailable ||
    !limit || limit < 1 || !Number.isSafeInteger(limit)) return;
  const used = history.contextUsage?.usedTokens;
  if (used === undefined || !Number.isSafeInteger(used) || used < 0) return { limit };
  const percent = Math.min(100, Math.round(used / limit * 100));
  return { limit, used, percent, left: Math.max(0, limit - used) };
}

export function usageSummary(status: ChatGptAccountStatus | undefined, stale: boolean, selected?: string | null) {
  if (status?.state !== 'available' || stale) return [];
  const rows = accountOrder(status).flatMap((id, i) => {
    const account = status.accounts?.find(a => a.profileId === id);
    return account && !account.duplicateOf ? [{ account, index: i + 1 }] : [];
  });
  const current = selected ?? status.preferredProfileId;
  const ordered = current ? rows.filter(({ account }) => account.profileId === current) : rows;
  return ordered.flatMap(({ account, index }) => {
    if (account.usage?.state !== 'ready' || account.health !== 'ready') return [];
    const windows = account.usage.windows.flatMap(window => {
      const left = remainingAllowance(window.usedPercent);
      if (left === null || window.usedPercent === null || window.usedPercent < 0 || window.usedPercent > 100) return [];
      const label = /^(168h|7d|week|weekly)$/i.test(window.label) ? '7d'
        : /^5h$/i.test(window.label) ? '5h' : /^24h$/i.test(window.label) ? 'Day' : window.label;
      return [{ label, left: Math.round(left), account: account.label, index }];
    });
    if (ordered.length === 1) return windows;
    return windows.sort((a, b) => a.left - b.left).slice(0, 1);
  }).slice(0, 2);
}
