import { z } from 'zod';

const text = z.string().trim();
const note = text.max(4000).optional();
const optionalDate = z.union([z.iso.date().refine(v => !v.startsWith('0000')), z.literal('')]).optional();

const score = z.number().int().min(0).max(495);
export const studentBody = z.object({
  id: z.uuid().optional(), fullName: text.min(1).max(150),
  phone: text.transform(v => v.replace(/[\s.()-]/g, '').replace(/^\+?84(\d{9})$/, '0$1'))
    .pipe(z.string().regex(/^0[35789]\d{8}$/)),
  email: text.toLowerCase().pipe(z.union([z.email().max(255), z.literal('')])).optional(),
  dateOfBirth: optionalDate, schoolOrWork: text.max(255).optional(), branchId: text.min(1),
  currentCourseId: z.union([z.uuid(), z.literal('')]).optional(), entryLc: score, entryRc: score, goalLc: score, goalRc: score,
  expectedStartMonth: z.union([text.regex(/^\d{4}-(0[1-9]|1[0-2])$/), z.literal('')]).optional(), note
});
export type StudentInput = z.infer<typeof studentBody>;
