import { z } from 'zod';

const text = z.string().trim();
const media = z.object({
  id: text.min(1), kind: z.enum(['image', 'audio', 'document']), fileName: text.min(1),
  mimeType: text.min(1), sizeBytes: z.number().int().nonnegative().optional(),
  durationSec: z.number().nonnegative().optional(), url: text,
  status: z.enum(['temporary', 'ready', 'failed']),
});
export const materialBody = z.object({
  id: text.min(1).optional(), code: text.toUpperCase().min(1).max(64).default(''),
  slug: text.toLowerCase().max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).default(''),
  title: text.min(1).max(255), description: text,
  publicCategory: z.enum(['listening-reading', 'exam-review', 'internal-only']),
  format: z.enum(['PDF', 'DOCX', 'PPTX', 'XLSX', 'Audio', 'Video', 'Image']),
  accessScope: z.enum(['public_web', 'all_students', 'by_course', 'by_class']),
  courseId: text.optional(), classId: text.optional(), targetRefLabel: text,
  media: media.nullable(), status: z.enum(['draft', 'published', 'hidden', 'archived']),
});
export type Material = z.infer<typeof materialBody>;
