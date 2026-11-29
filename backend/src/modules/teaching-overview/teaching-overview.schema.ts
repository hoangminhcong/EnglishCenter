import { z } from 'zod';
import { category } from '../teaching-grades/teaching-grades.service.ts';

export const classQuery = z.object({ classId: z.uuid().optional() });
export const gradeQuery = classQuery.extend({ category: category.optional() });
export const dateQuery = z.object({ today: z.iso.date().optional() });
