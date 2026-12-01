import { z } from 'zod';

export const comboBody = z.object({
  name: z.string().trim().min(1).max(200),
  tuitionVnd: z.int().nonnegative(),
  isActive: z.boolean(),
  courseIds: z.array(z.uuid().toLowerCase()).min(2, 'Chọn ít nhất hai khóa học.')
    .refine(ids => new Set(ids).size === ids.length, 'Mỗi khóa chỉ xuất hiện một lần trong combo.'),
});

export type ComboInput = z.infer<typeof comboBody>;
