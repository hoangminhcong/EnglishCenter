import { z } from 'zod';

export const category = z.enum(['mid', 'final', 'homework', 'quiz', 'regular', 'toeic_mock']);
const part = z.object({ correct: z.number().int().nonnegative(), total: z.number().int().positive() })
  .refine(p => p.correct <= p.total, 'Số câu đúng vượt tổng số câu.');
const parts = z.record(z.enum(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7s', 'p7d', 'p7t']), part);
const skill = z.number().int().min(0).max(1073741823);
export const gradeBody = z.object({
  id: z.uuid().optional(), classId: z.uuid(), studentId: z.uuid(), category,
  assessmentTitle: z.string().trim().min(1).max(200), examDate: z.iso.date(),
  maxListeningScore: skill.positive(), maxReadingScore: skill.positive(), listeningScore: skill.nullable(), readingScore: skill.nullable(),
  partBreakdown: parts.optional(), teacherComment: z.string().trim().max(10000).optional(), changeReason: z.string().trim().max(4000).optional()
}).refine(g => (g.listeningScore === null) === (g.readingScore === null)
  && (g.listeningScore ?? 0) <= g.maxListeningScore && (g.readingScore ?? 0) <= g.maxReadingScore, 'Điểm LC/RC phải đủ cặp và nằm trong thang điểm.');
export type GradeInput = z.infer<typeof gradeBody>;
