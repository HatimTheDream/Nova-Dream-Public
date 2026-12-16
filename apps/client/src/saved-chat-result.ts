import { canonical } from '../../../packages/domain/contracts';
import type { ConversationCleanupBatch, PermanentConversationCleanupBatch } from '../../../packages/domain/conversation-cleanup';
import { readSavedChatMove } from './conversation-cleanup-client';
import { checkedRemoval, readCleanupMode, readSavedChatRemoval, type PermanentCleanupOwner } from './conversation-permanent-cleanup-client';

type Batch = ConversationCleanupBatch | PermanentConversationCleanupBatch;
type Read = (key: string) => string | null;
const parse = (value: string | null) => value === null ? undefined : JSON.parse(value);
const invalid = () => Error('The original request could not be verified. Its saved record is unchanged.');

// The retired bulk tool may have left an unanswered request in this window.
// Look up its exact batch. Never rewrite the receipt, infer an acknowledgement or send a decision.
export async function savedChatResult(owner: PermanentCleanupOwner, permanent: boolean, read: Read, get: (path: string) => Promise<unknown>) {
  const suffix = ':' + owner.epoch + ':' + owner.deviceId + ':' + owner.windowId;
  const key = 'e3:conversation-' + (permanent ? 'permanent-' : '') + 'cleanup' + suffix;
  const raw = read(key);
  if (raw === null) return;
  const mode = 'e3:conversation-cleanup-mode' + suffix;
  readCleanupMode(parse(read(mode)), owner);
  const saved = permanent ? readSavedChatRemoval(parse(raw)) : readSavedChatMove(parse(raw));
  const { batchId, pending } = saved;
  if ('owner' in saved && (canonical(saved.owner) !== canonical(owner) || saved.anchor && saved.anchor.id !== batchId)) throw invalid();
  if (pending && (pending.command.epoch !== owner.epoch || !batchId ||
    (pending.kind === 'prepare' ? pending.command.requestId : pending.command.batchId) !== batchId)) throw invalid();
  if (!batchId) return;
  const data = await get('assistant/conversation-cleanup' + (permanent ? '/permanent' : '') + '?id=' + encodeURIComponent(batchId));
  if (read(key) !== raw) throw invalid();
  readCleanupMode(parse(read(mode)), owner);
  const batch: Batch = 'owner' in saved ? checkedRemoval(data, batchId, saved.anchor, saved.pending) : data as ConversationCleanupBatch;
  if (batch.format !== (permanent ? 2 : 1) || batch.id !== batchId || batch.epoch !== owner.epoch ||
    pending?.kind === 'decide' && batch.digest !== pending.command.digest ||
    pending?.kind === 'prepare' && (pending.command.action !== batch.action || canonical(pending.command.scope) !== canonical(batch.scope))) throw invalid();
  const ids = new Set(batch.targets.map(row => row.id));
  if (!ids.size || ids.size > 500 || ids.size !== batch.targets.length || ids.size !== batch.outcomes.length ||
    batch.outcomes.some((item, i) => item.id !== batch.targets[i].id || !['pending','applied','blocked','unconfirmed'].includes(item.state))) throw invalid();
  if (pending?.kind === 'prepare') {
    const selected = pending.command.targets;
    const captured = batch.targets.map(({ id, revision }) => ({ id, revision })).sort((a, b) => a.id.localeCompare(b.id));
    if (batch.mode !== (selected ? 'selected' : 'matching') ||
      selected && canonical([...selected].sort((a, b) => a.id.localeCompare(b.id))) !== canonical(captured)) throw invalid();
  }
  // Only the removal service records the ID of each applied chunk.
  const uncertain = pending?.kind === 'decide' && !(batch.format === 2 &&
    batch.revision > pending.command.expectedRevision &&
    batch.chunks.some(chunk => chunk.id === pending.command.requestId && chunk.decision === pending.command.decision));
  const status = uncertain ? 'The original decision is unconfirmed. These are the last recorded results.' :
    batch.state === 'cancelled' ? 'Review cancelled.' : batch.state === 'review' ? 'Review only. No chats changed.' :
    batch.running ? 'Still in progress.' : 'Last recorded results';
  const rows = batch.targets.map(({ id, title }, i) => {
    const item = batch.outcomes[i];
    return { id, title, state: 'nativeRestorePending' in item && item.nativeRestorePending
      ? 'Restored locally, native status unconfirmed' : item.state };
  });
  return { status, rows };
}
