import { z } from 'zod';

export const submitBody = z.object({ classId: z.uuid(), note: z.string().trim().min(1).max(4000) });
export const reviewBody = z.object({
  requestId: z.uuid(), decision: z.enum(['Approved', 'Rejected']), reviewNote: z.string().trim().max(4000).optional()
});
export type Submission = z.infer<typeof submitBody>;
export type Review = z.infer<typeof reviewBody>;
