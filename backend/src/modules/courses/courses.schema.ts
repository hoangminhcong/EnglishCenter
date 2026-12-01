import { z } from 'zod';

export const courseStatusBody = z.object({ status: z.enum(['draft', 'active', 'paused', 'archived']) });
export const publicCourseQuery = z.object({
  featured: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
});

const scoreThreshold = z.int().min(0).max(990).nullable().optional();

export const courseBody = courseStatusBody.extend({
  id: z.string().min(1).optional(),
  slug: z.string().trim().toLowerCase().max(150).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  code: z.string().trim().toUpperCase().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  scheduleTitle: z.string().trim().max(200),
  scheduleSubtitle: z.string().trim().max(255),
  milestoneId: z.string().trim(),
  minEntryScore: scoreThreshold,
  passingScore: scoreThreshold,
  targetScoreLabel: z.string().trim().max(120),
  level: z.string().trim().max(100),
  duration: z.string().trim().max(120),
  sessionsCount: z.int32().positive(),
  listedTuitionVnd: z.int().nonnegative(),
  shortDescription: z.string().trim(),
  description: z.string().trim(),
  highlights: z.array(z.string().trim()),
  thumbnail: z.string().trim(),
  isFeatured: z.boolean(),
});

export type CourseInput = z.infer<typeof courseBody>;
export type CourseStatus = z.infer<typeof courseStatusBody>['status'];
