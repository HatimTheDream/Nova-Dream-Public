import { z } from 'zod';
import { assistantRequestSchema } from './assistant.js';
export const dictationStartSchema = assistantRequestSchema.extend({ draftId: z.string().min(1).max(200),
  expectedRoute: z.string().regex(/^(browser:openai|relay:[a-z0-9_.-]{1,100})$/i).optional(),
  recoverOnly: z.literal(true).optional(),
}).strict();
export const dictationActionSchema = assistantRequestSchema.extend({ attemptId: z.string().uuid() }).strict();
export const dictationAudioSchema = dictationActionSchema.extend({ sequence: z.number().int().nonnegative(), audio: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(24000) }).strict();
export type DictationTurn = { id: string; text: string; final: boolean; order?: number; previousTurnId?: string | null };
export type DictationAttempt = { id: string; requestId: string; epoch: string; deviceId: string; draftId: string; generation: string; state: 'preparing' | 'listening' | 'ending' | 'ended' | 'failed'; route?: 'browser'; cleanupPending?: boolean; nativeKey?: string; browserNativeId?: string; nativeId?: string; transcriptId?: string; encoding?: 'mulaw' | 'pcm16'; sampleRate?: number; text: string; final: boolean; turns?: DictationTurn[]; error?: string; sequence: number; updatedAt: number };
