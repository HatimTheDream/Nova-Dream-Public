import { useRef } from 'react';
import type { Draft, Snapshot } from '../../../packages/domain/contracts';
import { assistantSpace, type AssistantSpace } from '../../../packages/domain/assistant-space';
import { pendingProjectRequest, validDestination } from './project-choice';

type Props = {
  snapshot: Snapshot;
  draft: Draft;
  space: AssistantSpace;
  blocked: boolean;
  active: () => boolean;
  change: (edit: (draft: Draft) => Draft) => boolean;
  notice: (message: string) => void;
};

// Recheck the live journal and the exact project revision when a choice is
// applied. An open dialog may outlive an autosave, a voice start or a refresh.
export function useDraftProject(props: Props) {
  const { snapshot, draft, space } = props;
  const unavailable = props.blocked || assistantSpace(draft) !== space || !!draft.conversationId || !!draft.refineSource;
  const current = useRef({ unavailable, snapshot, space });
  current.current = { unavailable, snapshot, space };

  function choose(id: string | null, revision?: number) {
    const live = current.current;
    if (unavailable || live.unavailable || !props.active() || space !== live.space ||
        snapshot.deviceId !== live.snapshot.deviceId || snapshot.epoch !== live.snapshot.epoch ||
        pendingProjectRequest(snapshot.deviceId, space) ||
        !validDestination(live.snapshot, space, id === null ? null : { id, revision: revision ?? 0 })) return false;
    if (draft.projectId === id) return true;
    try {
      const kept = props.change(value => {
        if (value.projectId !== draft.projectId || assistantSpace(value) !== space ||
            value.conversationId || value.refineSource) throw Error('Draft context changed');
        return { ...value, projectId: id };
      });
      if (!kept) props.notice('This project choice is only in this window. Retry saving before leaving.');
      return true;
    } catch { return false; }
  }

  return { choose, blocked: unavailable || pendingProjectRequest(snapshot.deviceId, space) };
}
