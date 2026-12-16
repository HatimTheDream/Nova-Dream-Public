import { z } from 'zod';

/** Advice only. A lens changes the question, never what a participant can access. */
export const reviewSkills = {
  start: { name: 'First Step', instruction: 'Find the smallest action that produces a visible result.' },
  timing: { name: 'Time Check', instruction: 'Test the time estimate against the given due date. Flag missing timing facts.' },
  sequence: { name: 'Step Order', instruction: 'Check whether the named step can happen now and what must come first.' },
  handoff: { name: 'Dependencies', instruction: 'Find the handoff to confirm. Do not assume an unseen dependency is clear.' },
  risk: { name: 'Risk Check', instruction: 'Look for a costly assumption and give a reversible way to test it.' },
} as const;
export type ReviewSkill = keyof typeof reviewSkills;
export const skillKeys = Object.keys(reviewSkills) as ReviewSkill[];
const skill = z.enum(skillKeys as [ReviewSkill, ...ReviewSkill[]]);
export const reviewRule = z.object({
  when: z.enum(['ask', 'complex']),
  limit: z.number().int().min(1).max(4),
  skills: z.array(skill).max(skillKeys.length).refine(items => new Set(items).size === items.length),
  automatic: z.array(skill).max(skillKeys.length).optional(),
}).strict().refine(r=>!r.automatic || (new Set(r.automatic).size===r.automatic.length &&
  r.automatic.every(s=>r.when==='complex' && r.skills.includes(s))), 'Automatic skills must also be offered.');
export type ReviewRule = z.infer<typeof reviewRule>;
export type ReviewOffer = ReviewRule & { remaining: number };
/** Original complex reviews opted into every offered skill. Explicit subsets only narrow them. */
export const automaticSkills=(rule:ReviewRule)=>rule.when==='complex'?(rule.automatic??rule.skills):[];
export const offersSkill=(rule:ReviewRule,key:ReviewSkill,automatic:boolean)=>
  rule.skills.includes(key) && (!automatic || automaticSkills(rule).includes(key));
export const secondOpinion = z.object({
  reviewer: z.string().min(1).max(100),
  focus: skill,
  check: skill,
}).strict().refine(p => p.focus !== p.check, 'Choose different skills.');
export type SecondOpinion = z.infer<typeof secondOpinion>;

type Facts = { dependencies: number; completed: number; total: number; estimateMinutes?: number; due?: string };
export const reviewReasons = {
  requested: 'You requested a second opinion',
  dependency: 'A handoff needs checking',
  duration: 'At least 45 minutes of work',
  sequence: 'Four or more steps left',
} as const;
export type ReviewReason = keyof typeof reviewReasons;
export function complexity(f: Facts): Exclude<ReviewReason, 'requested'> | undefined {
  if (f.dependencies) return 'dependency';
  if ((f.estimateMinutes ?? 0) >= 45) return 'duration';
  if (f.total - f.completed >= 4) return 'sequence';
}
export function skillOptions(f: Facts, skills: ReviewSkill[]) {
  const ranked: ReviewSkill[] = [];
  if (f.dependencies) ranked.push('handoff');
  if (f.due || f.estimateMinutes) ranked.push('timing');
  if (f.total - f.completed > 1) ranked.push('sequence');
  ranked.push('start', 'risk');
  return [...new Set([...ranked, ...skillKeys])].filter(s => skills.includes(s));
}
export type ReviewCandidate = { id: string; team?: ReviewOffer };
/** Respect the selected lead, then prefer complementary skills among available specialists. */
export function matchReview(f: Facts, lead: ReviewCandidate, helpers: ReviewCandidate[], automatic: boolean) {
  const eligible = (c: ReviewCandidate) => !!c.team?.remaining && (!automatic || c.team.when === 'complex');
  if (!eligible(lead) || (automatic && !complexity(f))) return;
  const support = helpers.filter(h => h.id !== lead.id && eligible(h));
  const ranked = skillOptions(f, skillKeys);
  for (const focus of ranked) {
    const first = support.filter(c => offersSkill(c.team!,focus,automatic));
    for (const check of ranked) {
      if (check === focus) continue;
      const other = support.filter(c => offersSkill(c.team!,check,automatic));
      for (const helper of first) {
        const reviewer = other.find(c => c.id !== helper.id);
        if (reviewer) return { helper: helper.id, second: { reviewer: reviewer.id, focus, check } };
      }
    }
  }
}

export function permitsReview(offers: (ReviewOffer | undefined)[], selection: SecondOpinion, automatic: boolean) {
  return offers.length === 3 && offers.every(o => !!o?.remaining && (!automatic || o.when === 'complex')) &&
    selection.focus !== selection.check && !!offers[1] && offersSkill(offers[1],selection.focus,automatic) &&
    !!offers[2] && offersSkill(offers[2],selection.check,automatic);
}
