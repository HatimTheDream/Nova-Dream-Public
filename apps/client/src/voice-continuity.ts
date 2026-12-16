import type { Conversation } from '../../../packages/domain/assistant';
import type { VoiceAttempt, VoiceFinal } from '../../../packages/domain/voice';

export type VoiceReturn = {
  attemptId: string; epoch: string; conversationId: string; nativeId: string; nativeKey: string; projectId: string | null;
};
export function voiceReturn(attempt?: VoiceAttempt): VoiceReturn | undefined {
  const chat = attempt?.target.conversation;
  if (!attempt?.id || !attempt.epoch || !chat?.id || !chat.nativeId || !chat.nativeKey) return;
  return { attemptId: attempt.id, epoch: attempt.epoch, conversationId: chat.id, nativeId: chat.nativeId,
    nativeKey: chat.nativeKey, projectId: chat.projectId ?? null };
}
export function matchesVoiceReturn(target: VoiceReturn | undefined, epoch: string, chat?: Conversation) {
  return !!target && target.epoch === epoch && !!chat && chat.id === target.conversationId &&
    chat.nativeId === target.nativeId && chat.nativeKey === target.nativeKey &&
    (chat.projectId ?? null) === target.projectId && !chat.archived && !chat.deleted;
}
export function waitingCaptions(local: VoiceFinal[], remote: VoiceFinal[] = []) {
  // The host may have admitted an entry that is missing from the restored
  // browser journal. Count it once even when both still have an unsaved copy.
  const ids = new Set<string>();
  for (const entry of [...local, ...remote]) if (!entry.saved) ids.add(entry.entryId);
  return ids.size;
}
