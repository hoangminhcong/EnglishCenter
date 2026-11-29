import { z } from 'zod';

const text = z.string().trim();
const note = text.max(4000).optional();
const optionalDate = z.union([z.iso.date().refine(v => !v.startsWith('0000')), z.literal('')]).optional();
export const statusBody = z.object({ studentId: z.uuid(), actorUserId: z.uuid(), nextStatus: z.enum(['completed', 'dropped']), note });
export const reviewBody = z.object({
  registrationId: z.uuid(), nextStatus: z.enum(['Reviewing', 'NeedAdditionalInfo', 'Approved', 'Rejected']), reviewerNote: note
});
export const queueQuery = z.object({ today: z.iso.date().optional() });
export const contactBody = z.object({
  targetKey: z.uuid(), studentOrLeadName: text.min(1).max(150), phone: text.min(1).max(30),
  resultSummary: text.min(1).max(4000), nextFollowUpDate: optionalDate, note
});
export const confirmBody = z.object({ candidateKey: z.uuid(), targetClassId: z.uuid(), note });
export type StatusInput = z.infer<typeof statusBody>;
export type Review = z.infer<typeof reviewBody>;
export type Contact = z.infer<typeof contactBody>;
export type Confirm = z.infer<typeof confirmBody>;
