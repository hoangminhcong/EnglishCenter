import { z } from 'zod';
import { studyCategory, studyLevel, studySlug } from '../../shared/types/study-zone.ts';
import { isPermanentMediaUrl } from '../../shared/utils/media-url.ts';

const text = z.string().trim();
const ref = text.min(1).refine(id => !Object.hasOwn(Object.prototype, id), 'Mã định danh không hợp lệ.');
const option = z.object({ id: ref.max(64), label: z.enum(['A', 'B', 'C', 'D']), text });
const media = text.refine(url => url === '' || isPermanentMediaUrl(url), 'Dùng liên kết media cố định.');
const question = z.object({
  id: ref, displayOrder: z.int32().positive(), questionText: text, imageUrl: media, audioUrl: media,
  audioDurationSeconds: z.int32().nonnegative().optional(), options: z.array(option).max(4),
});
const key = z.object({
  questionId: ref, correctOptionId: text.max(64), explanation: text, audioTranscript: text.optional(), audioTranslation: text.optional(),
});
export const exerciseBody = z.object({
  id: ref.optional(), code: text.toUpperCase().min(1).max(64).default(''), slug: studySlug.max(200).default(''), category: studyCategory,
  topicId: ref, topicSlug: text.optional(), topicTitle: text, title: text.min(1).max(200), subtitle: text.max(255),
  description: text.optional(), level: studyLevel, durationMinutes: z.int32().nonnegative(), instructions: text,
  status: z.enum(['draft', 'published', 'hidden', 'archived']), questions: z.array(question), answerKeys: z.record(ref, key),
});
export const submissionBody = z.object({
  exerciseId: ref, revision: text.min(1).optional(), answers: z.record(ref, ref), durationSeconds: z.int32().nonnegative(),
});

// Allowlist every nested public field, including structured content from older records.
const block = z.discriminatedUnion('type', [
  z.object({ id: ref, type: z.literal('text'), content: z.string(), variant: z.enum(['instruction', 'passage', 'prompt']).optional() }),
  z.object({ id: ref, type: z.literal('image'), url: media, alt: text.optional(), caption: text.optional() }),
  z.object({ id: ref, type: z.literal('audio'), url: media, title: text.optional(), durationSeconds: z.number().nonnegative().optional() }),
]);
const blocks = z.array(block).optional();
const publicOption = z.object({ id: ref, label: text, text: z.string().optional(), audioUrl: media.optional(), imageUrl: media.optional(), content: blocks });
export const publicQuestion = z.object({
  id: ref, questionText: z.string(), audioUrl: media, imageUrl: media, audioDurationSeconds: z.number().optional(), imageAlt: text.optional(),
  content: blocks, difficulty: text.optional(), questionType: z.literal('single_choice'), displayOrder: z.number(), options: z.array(publicOption),
});
export type Exercise = z.infer<typeof exerciseBody>;
export type Submission = z.infer<typeof submissionBody>;
export type Review = Exercise['answerKeys'][string] & { selectedOptionId: string | null; isCorrect: boolean };
