import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import * as policies from './tuition.repository.ts';
import type { PolicyInput, PolicyStatus } from './tuition.schema.ts';

type Actor = { userId: string; displayName: string };
export const { listEffective } = policies;
export function listManaged(db: DbClient = pool) {
  return policies.listManaged(undefined, db);
}

function calculateNet(input: PolicyInput) {
  const remainingBasisPoints = BigInt(10_000 - Math.round(input.discountPercent * 100));
  const afterPercent = (BigInt(input.listedTuitionVnd) * remainingBasisPoints + 5_000n) / 10_000n;
  return Math.max(0, Number(afterPercent) - input.discountFixedVnd);
}

async function checkPeriod(id: string | undefined, status: PolicyStatus,
  period: Pick<PolicyInput, 'courseId' | 'effectiveFrom' | 'effectiveTo'>, db: DbClient) {
  // Serialize active-window decisions, including when this course has no policies yet.
  if (!await policies.lockCourse(period.courseId, db)) throw AppError.notFound('Không tìm thấy khóa học áp dụng.');
  if (status === 'active' && await policies.hasOverlap(period.courseId, period.effectiveFrom, period.effectiveTo, id, db)) {
    throw AppError.conflict('Khóa học đã có chính sách đang hiệu lực trùng khoảng ngày áp dụng.');
  }
}

async function recordChange(id: string, actor: Actor, note: string, db: DbClient) {
  await policies.appendHistory(id, actor.userId, actor.displayName, note, db);
  const [policy] = await policies.listManaged(id, db);
  return policy;
}

export async function save(id: string | undefined, input: PolicyInput, actor: Actor, db: DbClient = pool) {
  if (id && input.id && input.id !== id) throw AppError.badRequest('ID chính sách trên URL và trong nội dung phải trùng nhau.');
  try {
    return await inTransaction(async client => {
      if (id && !await policies.lockPolicy(id, client)) throw AppError.notFound('Không tìm thấy chính sách học phí.');
      await checkPeriod(id, input.status, input, client);
      const savedId = await policies.save(id, input, calculateNet(input), actor.userId, client);
      const note = input.changeReason || (id ? 'Cập nhật điều khoản chính sách học phí.' : 'Khởi tạo chính sách học phí.');
      return recordChange(savedId, actor, note, client);
    }, db);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      throw AppError.conflict('Mã chính sách học phí đã tồn tại.');
    }
    throw err;
  }
}

export async function setStatus(id: string, status: PolicyStatus, actor: Actor, db: DbClient = pool) {
  return inTransaction(async client => {
    const current = await policies.lockPolicy(id, client);
    if (!current) throw AppError.notFound('Không tìm thấy chính sách học phí.');
    if (status === 'active') await checkPeriod(id, status, current, client);
    await policies.setStatus(id, status, client);
    return recordChange(id, actor, `Chuyển trạng thái chính sách sang "${status}".`, client);
  }, db);
}
