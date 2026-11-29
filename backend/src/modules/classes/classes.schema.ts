import { z } from 'zod';
import { weekdays } from '../../shared/utils/weekdays.ts';

const text = z.string().trim().min(1);
const date = z.iso.date().refine(value => !value.startsWith('0000'));
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const flex = (value: string) => /^linh hoạt$/iu.test(value);

export const classBody = z.object({
  id: text.optional(),
  classCode: text.toUpperCase().max(64),
  className: text.max(200),
  courseId: text, branchId: text,
  studyMode: z.enum(['Offline', 'Online']),
  startDate: date, endDate: date.optional(),
  studyDays: text.max(100),
  startTime: text.max(10), endTime: z.string().trim().max(10),
  teacherId: text.optional(),
  roomLabel: z.string().trim().max(100).optional(),
  maxStudents: z.int32().positive(),
  status: z.enum(['upcoming', 'open', 'full', 'ongoing', 'completed', 'cancelled']),
  isPublishedOnWeb: z.boolean(),
}).superRefine((data, ctx) => {
  if (data.endDate && data.endDate < data.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Ngày kết thúc phải từ ngày khai giảng trở đi.' });
  }
  if (!weekdays(data.studyDays).length && !flex(data.studyDays)) {
    ctx.addIssue({ code: 'custom', path: ['studyDays'], message: 'Nhập các thứ trong tuần hoặc Linh hoạt.' });
  }
  if (flex(data.startTime) && (!data.endTime || flex(data.endTime))) return;
  if (!clock.test(data.startTime) || !clock.test(data.endTime) || data.startTime >= data.endTime) {
    ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'Giờ phải có dạng HH:mm và giờ kết thúc phải sau giờ bắt đầu.' });
  }
});

const integerQuery = z.string().regex(/^\d+$/).transform(Number);
export const scheduleQuery = z.object({
  month: integerQuery.pipe(z.int().min(1).max(12)),
  year: integerQuery.pipe(z.int().min(1).max(9999)).optional(),
  courseId: text.optional(), branchId: text.optional(),
});
export type ClassInput = z.infer<typeof classBody>;
export type ScheduleFilter = z.infer<typeof scheduleQuery>;
