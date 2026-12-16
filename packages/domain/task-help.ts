import { z } from 'zod';
import type { ReviewDecision } from './review-decision.js';
import { secondOpinion, type ReviewOffer, type ReviewReason, type SecondOpinion } from './review-skills.js';

const id=z.string().min(1).max(200), seal=z.string().regex(/^[a-f0-9]{64}$/);
const parent={taskId:id,taskRevision:z.number().int().positive()};
export const taskHelpQuery=z.object({...parent,taskRevision:z.coerce.number().int().positive()}).strict();
export const taskHelpCommand=z.object({...parent,requestId:z.uuid(),epoch:z.uuid(),review:seal,
  lead:id,helper:id,second:secondOpinion.optional(),confirmed:z.literal(true)}).strict().refine(c=>
    c.lead!==c.helper && (!c.second || ![c.lead,c.helper].includes(c.second.reviewer)), 'Choose different people for each role.');
export type TaskHelpCommand=z.infer<typeof taskHelpCommand>;
export type HelpFacts={
  title:string;step?:string;estimateMinutes?:number;due?:string;completed:number;total:number;dependencies:number;
};
export type HelpScope={
  taskId:string; taskRevision:number;source:string;facts:HelpFacts;deadline:number;mode:'requested'|'proactive';
  lead:string;helper:string;second?:SecondOpinion;
};
export type HelpChoice={id:string;name:string;position:string;minutes:number;team?:ReviewOffer};
export type ReviewReceipt = Omit<SecondOpinion,'reviewer'> & {
  reviewerName:string;
  reason: ReviewReason; startedAt: number;
  slots: {name:string;used:number;limit:number}[];
};
export type TaskHelpView={
  epoch:string;taskId:string;taskRevision:number;review:string;choices:HelpChoice[];facts:HelpFacts;reason?:string;teamLimit?:boolean;
  activity?:{lead:string;helper:string;mode:HelpScope['mode'];deadline:number;
    second?:ReviewReceipt;replies?:number;decision?:ReviewDecision;
    state:'queued'|'working'|'paused'|'finished'|'stopped'|'blocked';speaker?:string;
    answer?:string;exchange?:{name:string;text:string}[];meeting?:{id:string;revision:number};message?:string};
};

export type RecentHelp={taskId:string;taskRevision:number;at:number;state:'working'|'finished'|'paused';priority?:ReviewDecision['priority'];timing?:string};
