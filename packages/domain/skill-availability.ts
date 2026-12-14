import type { InstalledSkill } from './agent-skills.js';

export type SkillAvailability = 'available' | 'ready' | 'disabled' | 'restricted' | 'setup' | 'unexposed';
export function skillAvailability(skill: InstalledSkill): { state: SkillAvailability; label: string } {
  if (skill.disabled) return { state: 'disabled', label: 'Disabled on host' };
  if (skill.blockedByAllowlist || skill.blockedByAgentFilter) return { state: 'restricted', label: 'Restricted on host' };
  if (!skill.eligible) return { state: 'setup', label: 'Needs setup' };
  if (skill.modelVisible === false) return { state: 'unexposed', label: skill.commandVisible ? 'Command only' : 'Not exposed to Assistant' };
  if (skill.modelVisible === true) return { state: 'available', label: 'Available to Assistant' };
  return { state: 'ready', label: 'Ready · exposure unreported' };
}
