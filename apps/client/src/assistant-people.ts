import { createContext, useContext } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { Conversation } from '../../../packages/domain/assistant';
import { assistantSpace } from '../../../packages/domain/assistant-space';

export const AssistantPeople = createContext<Snapshot | undefined>(undefined);

export function assistantLead(snapshot?: Snapshot) {
  const team = snapshot?.teamRoles;
  const lead = team?.matches.nova;
  if (!team?.useAsAssistant || !lead || team.epoch !== snapshot?.epoch) return;
  return snapshot.records?.agent?.find(person => !person.value.archived && person.id === lead.id && person.revision === lead.revision);
}

export function ownerProfile(snapshot?: Snapshot) {
  return snapshot?.records?.profile?.find(row => row.id === 'profile:owner')?.value;
}

// Only the presentation follows the active profile. Captured names, permissions,
// prompts and original artwork remain available if a person leaves the team.
export function agentLook(snapshot: Snapshot | undefined, id: string | null | undefined, fallback: unknown) {
  const person = id && snapshot?.records?.agent?.find(row => row.id === id && !row.value.archived);
  return person ? person.value.appearance : fallback;
}

export function useAssistantPeople() {
  const snapshot = useContext(AssistantPeople);
  return { snapshot, lead: assistantLead(snapshot)?.value, owner: ownerProfile(snapshot) };
}

export function mainChatTarget(conversations: Conversation[], selected: string | null, previous?: string | null) {
  const eligible = (id?: string | null) => conversations.find(chat => chat.id === id && !chat.directAgent &&
    !chat.archived && !chat.deleted && assistantSpace(chat) === 'chat');
  return eligible(selected)?.id ?? eligible(previous)?.id ?? null;
}
