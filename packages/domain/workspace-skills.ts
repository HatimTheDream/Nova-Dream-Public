import { z } from 'zod';
import { agentModules, type AgentAccess } from './agent-capabilities.js';

export type WorkspaceSkill = keyof AgentAccess;
// Skills shared by every Nova profile. OpenClaw's main-agent inventory is a
// separate observation. It never supplies authority to an assignment or team.
export const workspaceSkills = {
  tasks: ['Tasks', 'Organize tasks and routines'],
  projects: ['Projects', 'Work with projects and their sources'],
  calendar: ['Calendar', 'Review events and prepare changes'],
  inbox: ['Inbox', 'Read threads and prepare replies'],
  contacts: ['Contacts', 'Look up people and keep details current'],
  content: ['Content', 'Work with drafts and source files'],
  profile: ['Profile', 'Review goals and progress with Tasks'],
  home: ['Home', 'Work with widgets and the home layout'],
  settings: ['Settings', 'Adjust preferences with Home'],
  computer: ['Computer', 'Use permitted linked devices'],
  browser: ['Browser', 'Use permitted browser actions'],
} as const satisfies Record<WorkspaceSkill, readonly [string, string]>;

const mode = z.enum(['ask', 'automatic']);
export const editRulesSchema = z.object({
  default: mode,
  skills: z.partialRecord(z.enum(agentModules), mode),
}).strict();
export type EditRules = z.infer<typeof editRulesSchema>;
export type EditMode = EditRules['default'];
export const editMode = (rules: EditRules | undefined, id: WorkspaceSkill): EditMode =>
  rules?.skills[id] ?? rules?.default ?? 'automatic';

// Resolve every scope of a write. A stricter rule in either the original
// design or the current one wins. This can add review but never grants access.
const recordSkills = new Map<string, WorkspaceSkill>([
  ['task', 'tasks'], ['routine', 'tasks'], ['project', 'projects'], ['content', 'content'],
  ['contact', 'contacts'], ['profile', 'profile'],
]);
export function writeSkills(operation: string, input: Record<string, unknown>): WorkspaceSkill[] {
  if (operation === 'records.save') {
    if (input.kind === 'layout') return ['settings', 'home'];
    const id = recordSkills.get(String(input.kind));
    return id ? [id] : [];
  }
  const prefix = operation.split('.')[0] as WorkspaceSkill;
  if (prefix === 'profile') return ['profile', 'tasks'];
  if (prefix === 'settings') return ['settings', 'home'];
  return agentModules.includes(prefix) ? [prefix] : [];
}

export function needsEditReview(pinned: EditRules | undefined, current: EditRules | undefined,
  operation: string, input: Record<string, unknown>) {
  const ids = writeSkills(operation, input);
  return !ids.length || ids.some(id => editMode(pinned, id) === 'ask' || editMode(current, id) === 'ask');
}

export type SkillProposal = { id: WorkspaceSkill; change: 'off' | 'read' | 'inherit' | EditMode };
// Accept only a whole, unambiguous instruction for the profile already open.
// Never infer recipients, spend, time windows or conditions from a prefix.
export function proposeSkillRule(source: string, final: boolean, access: AgentAccess): SkillProposal | undefined {
  if (!final || source.length > 160) return;
  const text = source.trim().toLowerCase().replace(/[.!]$/, '').replace(/\s+/g, ' ');
  for (const id of agentModules) {
    if (!access[id]) continue;
    if (text === `turn off ${id}` || text === `disable ${id}`) return { id, change: 'off' };
    if (access[id] !== 'edit') continue;
    if (text === `make ${id} read only` || text === `make ${id} read-only`) return { id, change: 'read' };
    if (text === `ask before editing ${id}` || text === `ask first for ${id}`) return { id, change: 'ask' };
    if (text === `use automatic for ${id}`) return { id, change: 'automatic' };
    if (text === `use the default for ${id}`) return { id, change: 'inherit' };
  }
}

export type SkillDesign = { access?: AgentAccess; editRules?: EditRules };
export function applySkillProposal(design: SkillDesign, { id, change }: SkillProposal): SkillDesign {
  const access = { ...design.access };
  if (!access[id]) return design;
  const skills = { ...design.editRules?.skills };
  if (change === 'off') delete access[id];
  else if (access[id] !== 'edit') return design;
  else if (change === 'read') access[id] = 'read';
  else if (change === 'inherit') delete skills[id];
  else skills[id] = change;
  return { access, editRules: { default: design.editRules?.default ?? 'automatic', skills } };
}
