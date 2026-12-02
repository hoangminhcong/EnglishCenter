import { z } from 'zod';
import { studyCategory, studyLevel, studySlug } from '../../shared/types/study-zone.ts';

export const topicsQuery = z.object({ category: studyCategory.optional() });
export const categoryBody = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim(), isActive: z.boolean() });
export const topicBody = z.object({
  id: z.string().min(1).optional(), category: studyCategory, slug: studySlug.max(150).default(''),
  title: z.string().trim().min(1).max(255), shortDescription: z.string().trim(),
  level: studyLevel, orderNumber: z.int32().positive(), isPublished: z.boolean(),
});
export type Topic = z.infer<typeof topicBody>;
export type CategoryMeta = z.infer<typeof categoryBody>;
