import type { AssistantConnection } from '../../../packages/domain/assistant';

/** Bound the extra status reads to a foreground startup. No change to the
 * output shelf, hidden-tab policy or the transport's own error backoff. */
export function awaitingAssistant(connection: Pick<AssistantConnection, 'state' | 'modelAuthReady'>): boolean {
  return connection.state === 'connecting' || connection.state === 'disconnected'
    || (connection.state === 'ready' && !connection.modelAuthReady);
}

export function assistantPollDelay(visible: boolean, active: boolean, settling: boolean, elapsed: number): number {
  if (visible && settling && elapsed < 45_000) return 1_000;
  return active ? 1_500 : visible ? 15_000 : 60_000;
}
