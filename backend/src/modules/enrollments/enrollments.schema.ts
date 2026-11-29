import { z } from 'zod';

const text = z.string().trim();
const note = text.max(4000).optional();
const money = z.number().int().nonnegative();
export const enrollBody = z.object({
  classId: z.uuid(), studentId: z.uuid(), agreedTuitionVnd: money.optional(), sourceRegistrationCode: text.min(1).max(64).optional(),
  listedTuitionSnapshotVnd: money.optional(), discountSnapshotVnd: money.optional(),
  tuitionPolicyIdSnapshot: z.uuid().optional(), tuitionPolicyCodeSnapshot: text.min(1).max(64).optional(),
  billingExemptionReason: z.enum(['transfer', 'retake', 'return_from_hold']).optional(), note
});
export const transferBody = z.object({ studentId: z.uuid(), fromClassId: z.uuid(), toClassId: z.uuid(), reason: text.min(1).max(4000) });
export type Enroll = z.infer<typeof enrollBody>;
export type Transfer = z.infer<typeof transferBody>;
