import { z } from 'zod';

const text = z.string().trim();
const amount = z.number().int().nonnegative();
export const registrationBody = z.object({
  registrationId: z.uuid().optional(), mode: z.enum(['draft', 'submit']), leadId: z.uuid(),
  courseId: z.uuid(), branchId: text.min(1), classId: z.uuid(),
  scoreGoal: z.object({
    skillCategory: z.enum(['listening_reading', 'speaking', 'writing', 'speaking_writing']), currentScore: amount.optional(),
    targetScore: amount, milestoneId: z.uuid().optional(), scaleVersionCode: text
  }),
  commitment: z.object({ advisedOutcomeLabel: text, attendanceAndHomeworkConditions: text, consultationNote: text, customerConfirmedInfo: z.boolean() }),
  estimatedTuition: z.object({
    policyId: z.uuid().optional(), policyCode: text.optional(), hasPricingData: z.boolean(), listedTuitionVnd: amount,
    discountProgramName: text.optional(), discountAmountVnd: amount, netEstimatedTuitionVnd: amount
  }), submitNote: text.optional()
});
export const transitionBody = z.object({ registrationId: z.uuid(), toStatus: z.enum(['Draft', 'Submitted', 'Reviewing', 'NeedAdditionalInfo', 'Approved', 'Rejected', 'Cancelled', 'Converted']), note: text.optional() });
export type Registration = z.infer<typeof registrationBody>;
export type Transition = z.infer<typeof transitionBody>;
