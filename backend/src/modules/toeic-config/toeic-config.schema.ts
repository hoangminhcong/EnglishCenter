import { z } from 'zod';

const code = z.string().trim().toUpperCase().min(1).max(64);
const text = z.string().trim().min(1);
const score = z.int32().nonnegative();
const date = z.iso.date().refine(value => !value.startsWith('0000'), 'Năm phải lớn hơn 0.');

export const scaleBody = z.object({
  versionCode: code.default(''),
  name: text.max(200),
  listeningMin: score, listeningMax: score,
  readingMin: score, readingMax: score,
  totalMin: score, totalMax: score,
  speakingMin: score, speakingMax: score,
  writingMin: score, writingMax: score,
  effectiveFrom: date,
  effectiveTo: date.nullable(),
  verifiedSource: text,
  changeReason: z.string().trim(),
}).superRefine((input, ctx) => {
  for (const skill of ['listening', 'reading', 'total', 'speaking', 'writing'] as const) {
    if (input[`${skill}Max`] < input[`${skill}Min`]) {
      ctx.addIssue({ code: 'custom', path: [`${skill}Max`], message: 'Điểm tối đa phải từ điểm tối thiểu trở lên.' });
    }
  }
  if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) {
    ctx.addIssue({ code: 'custom', path: ['effectiveTo'], message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' });
  }
});

const scaledScore = z.int().min(5).max(495).multipleOf(5);
const conversionRow = z.object({
  rawCorrectCount: z.int().min(0).max(100).optional(),
  correctCountLabel: text,
  listeningScaledScore: scaledScore,
  readingScaledScore: scaledScore,
});
export const conversionBody = z.object({
  versionCode: code.default(''),
  title: text.max(200),
  status: z.enum(['draft', 'active', 'archived']),
  effectiveFrom: date,
  scaleVersionId: text,
  verifiedSourceUrlOrCitation: text,
  rows: z.array(conversionRow).min(1).max(101),
}).superRefine(({ rows }, ctx) => {
  const thresholds = new Set<number>();
  rows.forEach((row, index) => {
    const count = row.rawCorrectCount ?? index;
    if (thresholds.has(count)) {
      ctx.addIssue({ code: 'custom', path: ['rows', index, 'rawCorrectCount'],
        message: 'Mỗi ngưỡng số câu đúng chỉ có một mức quy đổi.' });
    }
    thresholds.add(count);
  });
});

export const milestoneBody = z.object({
  id: text.optional(),
  code: code.default(''),
  label: text.max(150),
  isActive: z.boolean(),
  description: z.string().trim(),
  minScore: score,
  maxScore: score,
  applicabilityScope: z.enum(['new_courses_only', 'new_enrollments_only']),
  linkedCourseIds: z.array(text).transform(ids => [...new Set(ids)]),
}).refine(input => input.maxScore >= input.minScore, { path: ['maxScore'], message: 'Khoảng điểm không hợp lệ.' });

export type ScaleInput = z.infer<typeof scaleBody>;
export type ConversionInput = z.infer<typeof conversionBody>;
export type ConversionRow = z.infer<typeof conversionRow>;
export type MilestoneInput = z.infer<typeof milestoneBody>;
