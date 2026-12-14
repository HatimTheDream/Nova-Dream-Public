import type { Snapshot } from '../../../packages/domain/contracts';
import type { ProfileProgress } from '../../../packages/domain/profile-progression';
import { request } from './api';

type Scope = Pick<Snapshot, 'deviceId' | 'epoch' | 'cursor'>;
let current: { key: string; read: Promise<ProfileProgress> } | undefined;

// Profile and the task notice can observe the same save. Share only a pending
// read of this exact workspace revision. Never replay a resolved response.
export function studioRead({ deviceId, epoch, cursor }: Scope, timeout?: number) {
  const key = JSON.stringify([deviceId, epoch, cursor]);
  if (current?.key === key) return current.read;
  const read = request<ProfileProgress>('profile/progress', undefined, undefined, timeout)
    .finally(() => {
      if (current?.read === read) current = undefined;
    });
  current = { key, read };
  return read;
}
