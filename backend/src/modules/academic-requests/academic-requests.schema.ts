import { z } from 'zod';

const kind = z.enum(['hold', 'resume', 'transfer', 'retake']);
const note = z.string().trim().max(4000);
const date = z.iso.date().refine(day => !day.startsWith('0000'));
const status = z.enum(['Pending', 'Reviewing', 'Approved', 'Rejected', 'Completed', 'Cancelled']);
export const createBody = z.object({
  studentId: z.uuid(), requestType: kind, reason: note.min(1), detailNote: note,
  effectiveDate: date, holdUntilDate: date.optional(), targetClassId: z.uuid().optional()
});
export const supportBody = z.object({
  type: kind, reason: note.min(1), content: note.min(1), effectiveDate: date.optional(),
  holdUntilDate: date.optional(), contact: z.string().trim().max(255).optional()
});
export const transitionBody = z.object({
  requestId: z.uuid(), toStatus: status, resolutionNote: note.optional(), targetClassId: z.uuid().optional()
});
export type CreateRequest = z.infer<typeof createBody>;
export type Support = z.infer<typeof supportBody>;
export type Transition = z.infer<typeof transitionBody>;
