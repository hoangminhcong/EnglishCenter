import { z } from 'zod';

const text = z.string();
const number = z.number();
const strings = z.array(text);
const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), id: text, content: text, variant: z.enum(['instruction', 'passage', 'prompt', 'dialogue']).optional() }),
  z.object({ type: z.literal('image'), id: text, url: text, alt: text.optional(), caption: text.optional() }),
  z.object({ type: z.literal('audio'), id: text, url: text, title: text.optional(), durationSeconds: number.optional() }),
]);
const blocks = z.array(z.unknown()).transform(values => values.flatMap(value => {
  const item = block.safeParse(value);
  return item.success ? [item.data] : [];
}));
const media = { audioUrl: text.optional(), audioDurationSeconds: number.optional(), imageUrl: text.optional(), imageAlt: text.optional() };
const option = z.object({ id: text, label: z.enum(['A', 'B', 'C', 'D']), text: text.optional(), imageUrl: text.optional(), content: blocks });
const question = z.object({
  id: text, questionNumber: number, partNumber: number, groupId: text, questionText: text.optional(),
  ...media, content: blocks, options: z.array(option), displayOrder: number
});
const group = z.object({
  id: text, partNumber: number, groupTitle: text.optional(), audioGroupId: text,
  passageText: text.optional(), passages: strings, ...media, stimulus: blocks, questions: z.array(question), displayOrder: number
});
const part = z.object({
  id: text, partNumber: number, section: z.enum(['listening', 'reading']), title: text, englishTitle: text,
  vietnameseTitle: text, description: text, instructions: strings, contentTypesLabel: text, importantNotes: strings,
  questionCount: number, standardToeicCount: number, suggestedMinutes: number, allowStandaloneSelection: z.boolean(),
  questionGroups: z.array(group), displayOrder: number
});
export const publicTest = z.object({
  id: text, code: text, title: text, slug: text, collectionGroup: text, skillCategory: text,
  description: text, thumbnail: text, difficulty: text, testType: text, duration: number, totalQuestions: number,
  standardTotalQuestions: number, attemptsCount: number, createdAt: text, allowPartSelection: z.boolean(),
  availableDurationOptions: z.array(number), status: z.literal('published'), generalInstructions: strings,
  sampleCheckAudioUrl: text, parts: z.array(part)
});
export type PublicTest = z.infer<typeof publicTest>;
