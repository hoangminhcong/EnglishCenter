import { z } from 'zod';

export type ExamOwner = { userId?: string; guestHash?: string };
export const partNumber = z.int().min(1).max(7);
const parts = z.array(partNumber).max(7).refine(values => new Set(values).size === values.length);
export const practiceMode = z.enum(['full', 'custom_parts']);
export const audioStatus = z.enum(['NOT_PLAYED', 'PLAYING', 'LOCKED', 'COMPLETED']);
const stage = z.enum(['part_intro', 'questions']);
const answers = z.record(z.uuid(), z.uuid());
const flags = z.array(z.uuid());
export const progressBody = z.union([
  z.strictObject({ action: z.literal('confirm_part_intro'), partNumber, firstQuestionId: z.uuid().optional() }),
  z.strictObject({ audioGroupId: z.string().min(1), status: audioStatus }),
  z.strictObject({
    answers: answers.optional(), flaggedQuestionIds: flags.optional(), introducedParts: parts.optional(),
    currentPartNumber: partNumber.optional(), currentStage: stage.optional(), currentQuestionId: z.uuid().optional(),
    listeningCompleted: z.boolean().optional(), listeningJustCompletedNotice: z.boolean().optional()
  })
    .refine(value => Object.keys(value).length > 0),
]);
const audioState = z.object({
  audioGroupId: z.string(), partNumber, audioUrl: z.string(), status: audioStatus,
  startedAt: z.string().optional(), completedAt: z.string().optional()
});
const attempt = z.object({
  id: z.uuid(), studentId: z.uuid().optional(), testId: z.uuid(), testSlug: z.string(),
  testCode: z.string(), testTitle: z.string(), practiceMode, selectedParts: parts, selectedDuration: z.number(),
  startedAt: z.string(), deadlineAt: z.string(), timerPausedAt: z.string().optional(), submittedAt: z.string().optional(),
  status: z.enum(['in_progress', 'submitted', 'expired']), answers, flaggedQuestionIds: flags,
  audioStates: z.record(z.string(), audioState), introducedParts: parts, currentPartNumber: partNumber,
  currentStage: stage, currentQuestionId: z.string().optional(), listeningCompleted: z.boolean(), listeningJustCompletedNotice: z.boolean().optional()
});
export type ExamAttempt = z.infer<typeof attempt>;
export type ExamProgress = z.infer<typeof progressBody>;
