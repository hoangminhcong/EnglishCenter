import { z } from 'zod';

const text = z.string().trim();
const slug = text.toLowerCase().max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const http = z.url({ protocol: /^https?$/ }).refine(s => URL.canParse(s) && !new URL(s).username && !new URL(s).password);
const media = z.union([http, text.regex(/^\/(?!\/)[^\\\s]*$/), text.regex(/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+={0,2}$/i)]);
const base = { id: z.string().min(1).optional(), slug: slug.default('') };
const date = z.iso.date().refine(v => !v.startsWith('0000'));
const block = z.discriminatedUnion('type', [
  z.object({ id: text.min(1), type: z.literal('heading'), text: text.min(1) }),
  z.object({ id: text.min(1), type: z.literal('paragraph'), text: text.min(1) }),
  z.object({ id: text.min(1), type: z.literal('list'), items: z.array(text.min(1)).min(1) }),
  z.object({ id: text.min(1), type: z.literal('image'), src: media, alt: text, caption: text.optional() }),
  z.object({ id: text.min(1), type: z.literal('link'), href: http, label: text.min(1) })
]);
const emptyOrDate = z.union([date, z.literal('')]);
export const newsBody = z.object({
  ...base, title: text.min(1).max(300), excerpt: text, category: text.min(1).max(60),
  thumbnail: z.union([media, z.literal('')]), blocks: z.array(block).min(1), status: z.enum(['draft', 'scheduled', 'published', 'hidden', 'archived']),
  publishedDate: emptyOrDate, author: text.min(1).max(150)
});
export const jobBody = z.object({
  ...base, title: text.min(1).max(255), excerpt: text, position: text.min(1).max(150),
  type: z.enum(['Toàn thời gian', 'Bán thời gian', 'Thực tập', 'Cộng tác viên']), quantity: z.int32().positive(), branchId: text.min(1),
  branchLabel: text.max(255), salary: text.max(150), deadline: date, applicationEmail: z.email().max(255),
  image: z.union([media, z.literal('')]).optional(), description: z.array(text), requirements: z.array(text), benefits: z.array(text),
  status: z.enum(['draft', 'published', 'closed', 'archived'])
});
const score = z.number().int().min(5).max(495).multipleOf(5);
export const achievementBody = z.object({
  ...base, studentFullName: text.min(1).max(150), anonymizeName: z.boolean(),
  courseId: z.uuid(), courseName: text, examYear: z.number().int().min(2000).max(2100),
  listeningScore: score, readingScore: score, totalScore: z.number().int(), certificateImageUrl: z.union([media, z.literal('')]),
  shareQuote: text, publicConsentGranted: z.boolean(), consentNote: text, status: z.enum(['draft', 'published', 'hidden', 'archived']),
  publishedDate: emptyOrDate, updatedAt: text.min(1).optional()
});
const socialUrl = z.union([http, z.literal('')]);
export const centerBody = z.object({
  name: text.min(1).max(200), slogan: text.max(300), intro: text, hotline: text.min(1).max(50),
  email: z.email().max(255), address: text.min(1), workingHours: z.array(z.object({ id: text.min(1), label: text.min(1), time: text.min(1), note: text })),
  social: z.object({ facebook: socialUrl, zalo: socialUrl, messenger: socialUrl, instagram: socialUrl, youtube: socialUrl, tiktok: socialUrl }),
  copyrightText: text.max(255)
});
export const revokeBody = z.object({ reasonNote: text.min(1) });
const category = z.enum(['student', 'listening-reading', 'exam-review']);
export const articleQuery = z.object({
  category: category.optional(),
  categories: text.transform(v => v.split(',').map(s => s.trim())).pipe(z.array(category)).optional(),
  featured: z.enum(['true', 'false']).transform(v => v === 'true').optional(), limit: z.coerce.number().int().positive().max(2147483647).optional()
});
export type News = z.infer<typeof newsBody>;
export type Job = z.infer<typeof jobBody>;
export type Achievement = z.infer<typeof achievementBody>;
export type Center = z.infer<typeof centerBody>;
export type ArticleQuery = z.infer<typeof articleQuery>;
