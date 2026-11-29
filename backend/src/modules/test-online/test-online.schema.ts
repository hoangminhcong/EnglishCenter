import { z } from 'zod';
import { partNumber, practiceMode } from '../../shared/types/exam-session.ts';
export { progressBody } from '../../shared/types/exam-session.ts';

export const slug = z.string().trim().min(1).max(200);
export const resumeQuery = z.object({ testSlug: slug });
export const startBody = z.strictObject({
  testId: z.uuid(), testSlug: slug, practiceMode,
  selectedParts: z.array(partNumber).min(1).max(7).refine(parts => new Set(parts).size === parts.length),
  selectedDuration: z.int().positive()
});
export const submitBody = z.strictObject({ reason: z.enum(['submitted', 'expired']) });
export const discardBody = z.strictObject({}).optional();
const day = z.union([z.iso.date(), z.literal('')]).optional();
export const historyQuery = z.object({
  keyword: z.string().trim().max(255).optional(), testSlug: z.string().max(200).optional(),
  status: z.enum(['', 'all', 'in_progress', 'expired', 'submitted']).optional(), fromDate: day, toDate: day,
  sortOrder: z.enum(['newest', 'oldest']).default('newest')
}).refine(f => !f.fromDate || !f.toDate || f.fromDate <= f.toDate);
export type Start = z.infer<typeof startBody>;
export type HistoryQuery = z.infer<typeof historyQuery>;
