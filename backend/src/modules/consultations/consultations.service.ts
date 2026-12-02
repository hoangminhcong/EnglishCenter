import { inTransaction } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import type { Inquiry } from './consultations.schema.ts';
import * as repo from './consultations.repository.ts';

export { list } from './consultations.repository.ts';

export function receive(input: Inquiry) {
  return inTransaction(async db => {
    const schedule = input.scheduleId ? await repo.schedule(input.scheduleId, db) : undefined;
    if (input.scheduleId && !schedule) throw AppError.conflict('Lịch đã đóng đăng ký. Vui lòng chọn lịch khác.');
    await repo.insert({ ...input, ...schedule }, db);
    return { message: 'Đã tiếp nhận đăng ký tư vấn.' };
  });
}
