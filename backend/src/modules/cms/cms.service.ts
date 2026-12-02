import { inTransaction, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireContentAccess } from '../../shared/types/content-access.ts';
import { checkBodyId, type ContentAccess } from '../../shared/types/content-access.ts';
import type { News, Job, Achievement, Center, ArticleQuery } from './cms.schema.ts';
import * as repo from './cms.repository.ts';

export const { managed, publicAchievements } = repo;
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
type Input = News | Job | Achievement;
type Grants = { write: ContentAccess; publish: ContentAccess };
function isAchievement(input: Input): input is Achievement { return 'publicConsentGranted' in input; }
function isJob(input: Input): input is Job { return 'position' in input; }
export async function save(id: string | undefined, input: Input, grants: Grants, db: DbClient = pool) {
  if (input.id) checkBodyId(id ?? '', input.id);
  const kind = isAchievement(input) ? 'achievements' : isJob(input) ? 'jobs' : 'news';
  return inTransaction(async tx => {
    const old = id ? await repo.record(kind, id, true, tx) : undefined;
    if (id && !old) throw AppError.notFound('Không tìm thấy nội dung.');
    const owner = old ?? await repo.author(grants.write.userId, tx);
    if (!owner) throw AppError.forbidden('Thiếu hồ sơ nhân sự.');
    if (old) requireContentAccess(grants.write, old);
    const branch = isJob(input) ? await repo.branch(input.branchId, tx) : undefined;
    if (isJob(input) && !branch) throw AppError.badRequest('Cơ sở tuyển dụng không hoạt động hoặc không tồn tại.');
    const destination = branch ? { ...owner, branch_id: branch.id } : owner;
    requireContentAccess(grants.write, destination);
    const prevStatus = old?.data.status ?? 'draft';
    const priorConsent = old && isAchievement(old.data) ? old.data.publicConsentGranted : false;
    if (input.status !== prevStatus || ['published', 'scheduled', 'closed'].includes(input.status)
      || (isAchievement(input) && priorConsent && !input.publicConsentGranted)) {
      if (old) requireContentAccess(grants.publish, old);
      requireContentAccess(grants.publish, destination);
    }
    let saved: string;
    try {
      if (isAchievement(input)) {
        if (old && input.updatedAt && input.updatedAt !== old.data.updatedAt) {
          throw AppError.conflict('Hồ sơ đã thay đổi. Hãy mở lại hồ sơ để kiểm tra trạng thái đồng ý hiện tại.');
        }
        if (!await repo.course(input.courseId, tx)) throw AppError.badRequest('Khóa học không hoạt động hoặc không tồn tại.');
        if (input.status === 'published' && !input.publicConsentGranted) throw AppError.badRequest('Cần sự đồng ý trước khi công khai.');
        if ((input.publicConsentGranted || priorConsent) && !input.consentNote) throw AppError.badRequest('Nhập căn cứ đồng ý hoặc lý do thu hồi.');
        saved = await repo.achievement(id, { ...input, publishedDate: input.publishedDate || (input.status === 'published' ? today() : '') }, grants.write.userId, tx);
        if (priorConsent !== input.publicConsentGranted) await repo.consentEvent(saved, input.publicConsentGranted, input.consentNote, grants.write.userId, tx);
      } else if (isJob(input)) {
        saved = await repo.job(id, input, branch!, grants.write.userId, tx);
      } else {
        if (input.status === 'scheduled' && (!input.publishedDate || input.publishedDate <= today())) throw AppError.badRequest('Ngày hẹn đăng phải sau hôm nay.');
        saved = await repo.news(id, { ...input, publishedDate: input.publishedDate || (input.status === 'published' ? today() : '') }, grants.write.userId, tx);
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === '23505') throw AppError.conflict('Đường dẫn đã được sử dụng.');
      throw err;
    }
    return (await repo.record(kind, saved, false, tx))!.data;
  }, db);
}
export async function revoke(id: string, reason: string, access: ContentAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const row = await repo.record('achievements', id, true, tx);
    if (!row || !isAchievement(row.data)) throw AppError.notFound('Không tìm thấy thành tích.');
    requireContentAccess(access, row);
    if (!row.data.publicConsentGranted) return row.data;
    await repo.revoke(id, reason, tx);
    await repo.consentEvent(id, false, reason, access.userId, tx);
    return (await repo.record('achievements', id, false, tx))!.data;
  }, db);
}
async function settings(db: DbClient) {
  const c = await repo.center(db);
  const social = { facebook: '', zalo: '', messenger: '', instagram: '', youtube: '', tiktok: '', ...c.social };
  const workingHours = c.workingHours.map((h, index) =>
    ({ id: h.id || 'wh-' + (index + 1), label: h.label, time: h.time ?? h.hours ?? '', note: h.note ?? '' }));
  return { ...c, social, workingHours };
}
export async function managedCenter(db: DbClient = pool) {
  const { hotlineHref: _href, fanpage: _page, ...managed } = await settings(db);
  return managed;
}
export async function publicCenter(db: DbClient = pool) {
  const c = await settings(db);
  return {
    name: c.name, slogan: c.slogan, email: c.email, address: c.address, hotline: c.hotline, hotlineHref: c.hotlineHref || 'tel:' + c.hotline.replace(/[^0-9+]/g, ''),
    workingHours: c.workingHours.map(h => ({ label: h.label, hours: [h.time, h.note].filter(Boolean).join(' · ') })),
    social: c.social, fanpage: {
      coverTitle: c.fanpage.coverTitle || c.slogan, coverSubtitle: c.fanpage.coverSubtitle || c.name,
      coverImage: c.fanpage.coverImage, activityImage: c.fanpage.activityImage
    }, copyrightText: c.copyrightText
  };
}
export async function updateCenter(input: Center, user: string, db: DbClient = pool) {
  return inTransaction(async tx => { await repo.updateCenter(input, user, tx); return managedCenter(tx); }, db);
}
function publicNewsItem(n: News & { id: string }) {
  const content = n.blocks.flatMap(b => {
    if (b.type === 'list') return b.items;
    if (b.type === 'link') return [b.label + ' – ' + b.href];
    if (b.type === 'image') return [b.caption || b.alt].filter(Boolean);
    return [b.text];
  });
  return { id: n.id, title: n.title, excerpt: n.excerpt, content, category: n.category, date: n.publishedDate, image: n.thumbnail, status: 'published' };
}
export async function publicNews(id?: string, db: DbClient = pool) {
  const rows = (await repo.publicNews(id, db)).map(publicNewsItem);
  if (id && !rows.length) throw AppError.notFound('Không tìm thấy tin tức đã công bố.');
  return id ? rows[0] : rows;
}
export async function publicJobs(id?: string, db: DbClient = pool) {
  const rows = await repo.publicJobs(id, db);
  if (id && !rows.length) throw AppError.notFound('Không tìm thấy tin tuyển dụng đã công bố.');
  return id ? rows[0] : rows;
}
export async function articles(query: ArticleQuery, slug?: string, db: DbClient = pool) {
  const rows = await repo.articles(query, slug, db);
  if (slug && !rows.length) throw AppError.notFound('Không tìm thấy bài viết đã công bố.');
  return slug ? rows[0] : rows;
}
