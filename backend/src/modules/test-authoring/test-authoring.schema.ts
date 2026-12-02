import { z } from 'zod';
import { isPermanentMediaUrl } from '../../shared/utils/media-url.ts';

const text = z.string().trim();
const ref = text.min(1).refine(value => !Object.hasOwn(Object.prototype, value), 'Mã định danh không hợp lệ.');
const media = text.refine(value => !value || isPermanentMediaUrl(value), 'Dùng đường dẫn media cố định.');
const positive = z.int32().positive();
const partNumber = positive.max(7);
const status = z.enum(['draft', 'published', 'hidden', 'archived']);

export const createBody = z.object({
  code: text.toUpperCase().min(1).max(64).default(''), slug: text.toLowerCase().max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).default(''),
  title: text.min(1).max(255), collectionGroup: text.max(120), durationMinutes: positive,
  testType: z.enum(['Full Test 7 Parts', 'Mini Test', 'Luyện chuyên sâu']),
  difficulty: z.enum(['Cơ bản (350+)', 'Trung cấp (550+)', 'Khá (650+)', 'Nâng cao (750+)', 'Nâng cao (850+)', 'Chuyên sâu (850+)']),
});
const question = z.object({
  id: ref, partNumber, groupId: ref, questionNumber: positive, displayOrder: positive,
  questionText: text, audioUrl: media, imageUrl: media, audioDurationSeconds: z.int32().nonnegative().optional(),
  options: z.array(z.object({ id: ref, label: z.enum(['A', 'B', 'C', 'D']), text })).max(4),
});
const group = z.object({
  id: ref, partNumber, groupTitle: text.max(255), passageText: text, passages: z.array(text).optional(),
  audioUrl: media, imageUrl: media, audioDurationSeconds: z.int32().nonnegative().optional(),
  displayOrder: positive, questions: z.array(question),
});
const part = z.object({
  partNumber, partName: text.min(1).max(100), section: z.enum(['listening', 'reading']), groupedMode: z.boolean(),
  allowStandaloneSelection: z.boolean(), instructions: text, groups: z.array(group),
});
const key = z.object({ questionId: ref, correctOptionId: text, explanation: text, transcript: text.optional(), translation: text.optional() });
export const editableBody = createBody.extend({
  skillCategory: z.enum(['listening_reading', 'speaking_writing']), standardTotalQuestions: positive,
  allowPartSelection: z.boolean(), availableDurationOptions: z.array(positive), thumbnail: media,
  description: text, generalInstructions: z.array(text), scoreScaleVersionCode: text.max(64),
  parts: z.array(part).max(7), answerKeys: z.record(ref, key),
});
export const saveBody = editableBody.extend({ id: ref, updatedAt: text.min(1) });
export const publishBody = z.object({ changeNote: text, actorLabel: text, expectedUpdatedAt: text.min(1).optional() });
export const statusBody = z.object({ status });
export type DraftInput = z.infer<typeof createBody>;
export type Editable = z.infer<typeof editableBody>;
export type SaveInput = z.infer<typeof saveBody>;
export type Status = z.infer<typeof status>;
export type Metadata = Omit<Editable, 'parts' | 'answerKeys'>;
export type Content = Pick<Editable, 'parts' | 'answerKeys'>;
