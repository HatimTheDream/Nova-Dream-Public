import { z } from 'zod';
import { assistantRequestSchema } from './assistant.js';
export const chatGoalSchema = z.object({ id: z.string().min(1).max(200), objective: z.string().max(100000), status: z.enum(['active', 'paused', 'blocked', 'usage_limited', 'budget_limited', 'complete']), tokensUsed: z.number().nonnegative().optional(), createdAt: z.number().nonnegative().optional(), updatedAt: z.number().nonnegative().optional(), pausedAt: z.number().nonnegative().optional(), blockedAt: z.number().nonnegative().optional(), usageLimitedAt: z.number().nonnegative().optional(), budgetLimitedAt: z.number().nonnegative().optional(), completedAt: z.number().nonnegative().optional() });
export type ChatGoal = z.infer<typeof chatGoalSchema> & { displayObjective?: string };
export const chatGoalActionSchema = assistantRequestSchema.extend({ conversationId: z.string().uuid(), nativeId: z.string().uuid(), goalId: z.string().min(1).max(200), issuedAtMs: z.number().int().nonnegative(), action: z.enum(['pause', 'resume', 'complete', 'clear']) }).strict();

export { goalElapsedMs, goalElapsedLabel } from './chat-goal-clock.js';
