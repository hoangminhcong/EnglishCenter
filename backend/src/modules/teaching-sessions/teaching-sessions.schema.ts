import { z } from 'zod';

const text = z.string().trim().max(10000);
export const planBody = z.object({
  sessionId: z.uuid(), topicTitle: text.min(1).max(255), lcContent: text, rcContent: text, learningObjectives: text.min(1),
  materialLinks: z.array(z.url({ protocol: /^https?$/ })).max(100), homeworkBrief: text.optional(), teacherNote: text.optional(),
  completionStatus: z.enum(['planned', 'in_progress', 'completed'])
});
export const attendanceBody = z.object({
  sessionId: z.uuid(), todayYmdVn: z.iso.date(), editReason: text.optional(),
  entries: z.array(z.object({ studentId: z.uuid(), status: z.enum(['Present', 'Late', 'Excused', 'Unexcused']), note: text.optional() }))
    .min(1).refine(rows => new Set(rows.map(r => r.studentId)).size === rows.length, 'Học viên trùng trong danh sách.')
});
export type Plan = z.infer<typeof planBody>;
export type Attendance = z.infer<typeof attendanceBody>;
