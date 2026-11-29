import { z } from 'zod';

const text = z.string().trim();
const required = text.min(1);
const optional = (max: number) => text.max(max).optional();
const phone = text.transform(v => v.replace(/[\s.()-]/g, '').replace(/^\+?84(\d{9})$/, '0$1'))
  .pipe(z.string().regex(/^0[35789]\d{8}$/, 'Số điện thoại di động không hợp lệ.'));
const email = z.union([z.email().max(255), z.literal('')]);
const normalizedEmail = text.toLowerCase().pipe(email).optional();
const facebook = text.max(2000).refine(v => !v || URL.canParse(v) && ['https:', 'http:'].includes(new URL(v).protocol),
  'Đường dẫn Facebook cần dùng HTTP hoặc HTTPS.').optional();
export const intakeBody = z.object({
  source: z.enum(['footer-form', 'schedule-modal', 'course-page']), fullName: required.max(150), phone,
  email: normalizedEmail, facebook: text.max(2000).regex(/^(?:(?:https?:\/\/)?(?:www\.)?(?:facebook|fb)\.com\/\S+)?$/i)
    .transform(v => v && !/^https?:/i.test(v) ? 'https://' + v : v).optional(), school: optional(255), purpose: optional(4000), currentLevel: optional(1000),
  targetGoal: optional(1000), courseName: required.max(200), branchName: optional(200), preferredTime: optional(120), scheduleId: z.uuid().optional(), note: optional(4000)
})
  .refine(v => v.source !== 'schedule-modal' || !!v.scheduleId, { path: ['scheduleId'], message: 'Chọn lịch khai giảng.' });
const leadFields = z.object({
  fullName: required.max(150), phone, email: normalizedEmail, facebookUrl: facebook, schoolOrWork: optional(255),
  learningNeed: required, currentLevelNote: text.optional(), targetGoalNote: text.optional(), preferredContactTime: optional(120),
  interestedCourseIds: z.array(z.uuid()).transform(ids => [...new Set(ids)]), preferredBranchId: text.optional(),
  interestedClassId: z.union([z.uuid(), z.literal('')]).optional(), assignedSaleId: z.uuid(), allowDuplicateOverride: z.boolean().optional()
});
export const createLeadBody = leadFields.extend({ source: z.enum(['website-consultation', 'schedule-modal', 'course-page', 'manual']), consentSummary: text });
export const updateLeadBody = leadFields.extend({ leadId: z.uuid() });
export const duplicateQuery = z.object({ phone: phone.optional(), email: normalizedEmail, excludeLeadId: z.uuid().optional() })
  .refine(q => !!(q.phone || q.email), 'Nhập điện thoại hoặc email.');
export const leadStatusBody = z.object({ leadId: z.uuid(), toStatus: z.enum(['New', 'Contacting', 'Consulting', 'FollowUp', 'Interested', 'NotInterested', 'Lost', 'Registered']), reason: text.optional() });
export const consultationBody = z.object({
  leadId: z.uuid(), channel: z.enum(['phone', 'in_person', 'message', 'other']), summary: required,
  identifiedNeed: text, advisedCourseId: z.uuid().optional(), advisedClassId: z.uuid().optional(), outcome: required, note: text.optional()
});
export const interestBody = z.object({ leadId: z.uuid(), courseId: z.uuid(), classId: z.uuid().optional(), identifiedNeed: required, targetGoalNote: text, proposalReason: required });
export const followUpBody = z.object({ leadId: z.uuid(), dueAt: z.iso.datetime({ offset: true }), note: required });
export const followStatusBody = z.object({ status: z.enum(['Completed', 'Missed', 'Cancelled']) });
export const periodQuery = z.object({ period: z.enum(['today', '7d', '30d']) });
export type LeadInput = z.infer<typeof createLeadBody> | z.infer<typeof updateLeadBody>;
export type Intake = z.infer<typeof intakeBody>;
export type Duplicates = z.infer<typeof duplicateQuery>;
export type LeadStatus = z.infer<typeof leadStatusBody>;
export type Consultation = z.infer<typeof consultationBody>;
export type Interest = z.infer<typeof interestBody>;
export type FollowUp = z.infer<typeof followUpBody>;
export type FollowStatus = z.infer<typeof followStatusBody>['status'];
