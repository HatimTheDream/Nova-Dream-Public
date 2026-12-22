import { z } from 'zod';

export const roles = [
  { id: 'nova', title: 'Chief of staff', label: 'Nova' },
  { id: 'planner', title: 'Planner', label: 'Planner' },
  { id: 'coach', title: 'Personal Development Coach', label: 'Coach' },
  { id: 'communications', title: 'Communications', label: 'Communications' },
  { id: 'admin', title: 'Life Admin', label: 'Life Admin' },
  { id: 'research', title: 'Researcher', label: 'Researcher' },
  { id: 'creator', title: 'Creator', label: 'Creator' },
  { id: 'engineer', title: 'Engineer', label: 'Engineer' },
] as const;
export type RoleId = typeof roles[number]['id'];
const roleIds = roles.map(role => role.id);
// Check input keys before parsing a record. Ignoring a special key must not turn a malformed save into a clear.
const matches = z.preprocess(value => {
  if (value && typeof value === 'object' && Object.keys(value).some(key => !roleIds.some(id => key === id))) return null;
  return value;
}, z.partialRecord(z.enum(roleIds), z.object({
  id: z.string().min(1).max(200).startsWith('agent:'), revision: z.number().int().positive(),
}).strict()).refine(value => {
  const ids = Object.values(value).map(item => item!.id);
  return new Set(ids).size === ids.length;
}, 'Choose a different profile for each role.'));

export const teamRolesKey = 'workspace:team-roles';

export type OrchestratorBrief = {
  agentId: string; revision: number; teamRevision: number; name: string; guidance: string;
};

// Keep the stored chart readable by older builds. Assistant consent is separate.
export const storedRolesSchema = z.object({
  epoch: z.uuid(), revision: z.number().int().nonnegative(), matches,
}).strict();
export const teamRolesSchema = storedRolesSchema.extend({
  // Explicitly approved guidance for ordinary Assistant turns. No change to authority.
  useAsAssistant: z.literal(true).optional(),
}).strict();
export const saveRolesSchema = /* @__PURE__ */ (() => (teamRolesSchema.omit({ revision: true }).extend({
  requestId: z.uuid(), expectedRevision: z.number().int().nonnegative(),
}).refine(value => !value.useAsAssistant || !!value.matches.nova, 'Choose a chief of staff first.')))();
export type TeamRoles = z.infer<typeof teamRolesSchema>;
export type SaveRoles = z.infer<typeof saveRolesSchema>;
