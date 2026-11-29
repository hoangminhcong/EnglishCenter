import { z } from 'zod';

const text = z.string().trim().max(10000);
const link = z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).optional();
const correct = z.number().int().min(0).max(2147483647);
const scores = z.object({ lc: correct, rc: correct });
const band = z.number().int().min(0).max(495);
const fields = z.object({
  sessionId: z.uuid(), code: text.min(1).max(64).toUpperCase(), title: text.min(1).max(255), instructions: text.min(1),
  attachmentUrl: link, dueDate: z.iso.date(), submissionFormat: z.enum(['drive_link', 'lc_rc_sheet', 'file_url']),
  maxScore: z.number().int().positive().max(9999), isDemoTest: z.boolean().optional(),
  partMaxQuestions: z.object({ lc: correct.positive(), rc: correct.positive() }).optional(),
  targetScope: z.enum(['whole_class', 'group', 'individual_students']), targetGroupLabel: text.max(100).optional(),
  targetStudentIds: z.array(z.uuid()).optional()
});
export const createBody = fields.extend({ classId: z.uuid() });
export const updateBody = fields.extend({ assignmentId: z.uuid() });
export const closeBody = z.object({ reason: text.optional() });
export const submissionBody = z.discriminatedUnion('submissionType', [
  z.object({ submissionType: z.literal('homework'), driveLink: link, studentAnswerNote: text.optional(), partScores: scores }),
  z.object({ submissionType: z.literal('demo'), demoScores: z.object({ lc: band, rc: band, total: z.number().int().min(0).max(990) }) })
]);
export const gradingBody = z.object({
  submissionId: z.uuid(), decision: z.enum(['Graded', 'ReturnedForRevision']), score: z.number().min(0).max(9999.99).multipleOf(0.01).nullable(),
  teacherFeedback: text, evaluationOutcome: z.enum(['passed', 'failed']).optional(),
  demoScores: z.object({ lcScore: band, rcScore: band, totalScore: z.number().min(0).max(990), isConfirmedByTeacher: z.boolean() }).optional()
});
export type Assignment = z.infer<typeof fields>;
export type Create = z.infer<typeof createBody>;
export type Update = z.infer<typeof updateBody>;
export type Submission = z.infer<typeof submissionBody>;
export type Grading = z.infer<typeof gradingBody>;
