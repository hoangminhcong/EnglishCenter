import { z } from 'zod';

export const courseStatusBody = z.object({ status: z.enum(['draft', 'active', 'paused', 'archived']) });
export const publicCourseQuery = z.object({
  featured: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
});

const text = z.string().trim();
const lines = z.array(text).transform(items => items.filter(Boolean));
const imageLocation = z.union([
  z.url({ protocol: /^https?$/ }),
  text.regex(/^\/(?!\/)[^\\\s]*$/),
  text.max(960_000).regex(/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+={0,2}$/i),
  z.literal(''),
]);
const mediaLink = z.union([z.url({ protocol: /^https?$/ }), text.regex(/^\/(?!\/)[^\\\s]*$/), z.literal('')]);
const heading = text.optional();
const entryId = text.min(1);
export const courseContentBody = z.object({
  revision: text.min(1),
  bannerImage: imageLocation.optional(),
  introduction: z.object({ heading, paragraphs: lines,
    bullets: z.array(z.object({ id: entryId, lead: text.optional(), text: text.min(1) })).optional(),
    images: z.array(z.object({ src: imageLocation.pipe(z.string().min(1)), alt: text, caption: text.optional() })).optional(),
  }).optional(),
  benefits: z.object({ heading, image: imageLocation.optional(), imageAlt: text.optional(),
    items: z.array(z.object({ id: entryId, title: text.min(1), description: text })),
  }).optional(),
  expectedOutcomes: z.object({ heading, items: lines, media: z.object({
    thumbnailUrl: imageLocation, videoUrl: mediaLink.optional(), title: text.optional(), durationLabel: text.optional(),
  }).optional() }).optional(),
  teachingMethod: z.object({ heading, paragraphs: lines, highlights: lines.optional() }).optional(),
  curriculum: z.array(z.object({ id: entryId, title: text.min(1), sessions: text.optional(), topics: lines })).optional(),
  gallery: z.array(z.object({ src: imageLocation.pipe(z.string().min(1)), caption: text.optional() })).optional(),
  testimonials: z.array(z.object({ id: entryId, studentName: text.min(1), score: text, schoolOrWork: text.optional(),
    avatar: imageLocation.optional(), comment: text.min(1) })).optional(),
  faqs: z.array(z.object({ id: entryId, question: text.min(1), answer: text.min(1) })).optional(),
});
export type CourseContentInput = z.infer<typeof courseContentBody>;

export const courseBody = courseStatusBody.extend({
  id: z.string().min(1).optional(),
  slug: z.string().trim().toLowerCase().max(150).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).default(''),
  code: z.string().trim().toUpperCase().min(1).max(64).default(''),
  name: z.string().trim().min(1).max(200),
  scheduleTitle: z.string().trim().max(200),
  scheduleSubtitle: z.string().trim().max(255),
  milestoneId: z.string().trim(),
  targetScoreLabel: z.string().trim().max(120),
  level: z.string().trim().max(100),
  duration: z.string().trim().max(120).optional(),
  sessionsCount: z.int32().positive(),
  listedTuitionVnd: z.int().nonnegative(),
  shortDescription: z.string().trim(),
  description: z.string().trim(),
  highlights: z.array(z.string().trim()),
  thumbnail: imageLocation,
  isFeatured: z.boolean(),
});

export type CourseInput = z.infer<typeof courseBody>;
export type CourseStatus = z.infer<typeof courseStatusBody>['status'];
