import { z } from 'zod';

const requiredText = z.string().trim().min(1);
export const syllabusBody = z.object({
  courseId: requiredText,
  versionCode: requiredText.toUpperCase().max(64),
  effectiveFrom: z.iso.date().refine(date => !date.startsWith('0000')),
  summaryNote: requiredText,
  cloneFromSyllabusId: requiredText.optional(),
});

export const sessionBody = z.object({
  id: requiredText.optional(),
  sessionNumber: z.int32().positive(),
  activityType: z.enum(['class', 'review', 'demo', 'mid', 'final']),
  topicTitle: requiredText.max(255),
  learningObjectives: requiredText,
  lcSummary: z.string().trim(),
  rcSummary: z.string().trim(),
  teachingMaterials: z.array(requiredText),
});

export type SyllabusInput = z.infer<typeof syllabusBody>;
export type SessionInput = z.infer<typeof sessionBody>;
export type SyllabusSession = SessionInput & { id: string };
