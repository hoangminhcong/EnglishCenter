import { directoryQuery } from '../../shared/utils/directory-page.ts';
import { z } from 'zod';

const text = z.string().trim();
const required = text.min(1);
const optional = (max: number) => text.max(max).optional();
const phone = text.transform(v => v.replace(/[\s.()-]/g, '').replace(/^\+?84(\d{9})$/, '0$1'))
  .pipe(z.string().regex(/^0[35789]\d{8}$/, 'Số điện thoại di động không hợp lệ.'));
const email = z.union([z.email().max(255), z.literal('')]);
const normalizedEmail = text.toLowerCase().pipe(email).optional();
const source = z.enum(['footer-form', 'schedule-modal', 'course-page']);
export const inboxQuery = directoryQuery.extend({ source: source.optional() });
export const intakeBody = z.object({
  source, fullName: required.max(150), phone,
  email: normalizedEmail, facebook: text.max(2000).regex(/^(?:(?:https?:\/\/)?(?:www\.)?(?:facebook|fb)\.com\/\S+)?$/i)
    .transform(v => v && !/^https?:/i.test(v) ? 'https://' + v : v).optional(), school: optional(255), purpose: optional(4000), currentLevel: optional(1000),
  targetGoal: optional(1000), courseName: required.max(200), branchName: optional(200), preferredTime: optional(120), scheduleId: z.uuid().optional(), note: optional(4000)
})
  .refine(v => v.source !== 'schedule-modal' || !!v.scheduleId, { path: ['scheduleId'], message: 'Chọn lịch khai giảng.' });
export type Inquiry = z.infer<typeof intakeBody>;
