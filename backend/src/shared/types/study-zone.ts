import { z } from 'zod';

export const studyCategory = z.enum(['grammar', 'vocabulary', 'listening']);
export const studyLevel = z.enum(['Cơ bản (350+)', 'Trung cấp (450–600+)', 'Nâng cao (700+)', 'Chuyên sâu (800+)']);
export const studySlug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
