import { z } from 'zod';

export const policyStatusBody = z.object({ status: z.enum(['draft', 'active', 'expired', 'archived']) });
const date = z.iso.date().refine(value => !value.startsWith('0000'), 'Năm phải lớn hơn 0.');
export const policyBody = policyStatusBody.extend({
  id: z.string().min(1).optional(),
  policyCode: z.string().trim().toUpperCase().min(1).max(64).default(''),
  courseId: z.string().trim().min(1),
  courseName: z.string(),
  listedTuitionVnd: z.int().positive(),
  discountProgramName: z.string().trim().max(200),
  discountPercent: z.number().min(0).max(100).refine(n => Number(n.toFixed(2)) === n, 'Tối đa hai chữ số thập phân.'),
  discountFixedVnd: z.int().nonnegative(),
  effectiveFrom: date,
  effectiveTo: date.nullable(),
  applicabilityNote: z.string().trim(),
  changeReason: z.string().trim(),
}).refine(input => !input.effectiveTo || input.effectiveTo >= input.effectiveFrom,
  { path: ['effectiveTo'], message: 'Ngày kết thúc phải từ ngày bắt đầu hiệu lực trở đi.' });

export type PolicyInput = z.infer<typeof policyBody>;
export type PolicyStatus = z.infer<typeof policyStatusBody>['status'];
