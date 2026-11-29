import { randomUUID } from 'node:crypto';
import { pool, inTransaction, type DbClient } from '../../config/db.ts';
import { toeicParts } from '../../shared/constants/toeic-parts.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { requireAcademicAccess } from '../../shared/types/academic-access.ts';
import { checkBodyId, type SalesAccess } from '../../shared/types/sales-access.ts';
import { getActiveConversion, getAuthoringScale } from '../toeic-config/toeic-config.service.ts';
import * as repo from './test-authoring.repository.ts';
import { editableBody, type Editable, type DraftInput, type SaveInput, type Status } from './test-authoring.schema.ts';

function template(): Editable['parts'] {
  return toeicParts.map((part, index) => ({
    partNumber: index + 1, partName: 'Part ' + (index + 1) + ': ' + part.english,
    section: index < 4 ? 'listening' : 'reading', groupedMode: [3, 4, 6, 7].includes(index + 1),
    allowStandaloneSelection: true, instructions: part.instructions, groups: [],
  }));
}

function nextNumber(row: repo.RecordRow) {
  return Math.max(row.next_version, row.active_version_number + (row.protected ? 1 : 0));
}

function current(row: repo.RecordRow): Editable {
  const parts = template().map(part => row.current_content.parts.find(p => p.partNumber === part.partNumber) ?? part);
  return { ...row.metadata, parts, answerKeys: row.current_content.answerKeys };
}

function record(row: repo.RecordRow) {
  const draft = row.authoring_draft;
  const { parts, answerKeys, ...meta } = draft ?? current(row);
  const live = row.protected && draft ? current(row) : { parts, answerKeys };
  const workingDraft = row.protected && draft ? { parts, answerKeys, versionNumber: nextNumber(row), updatedAt: row.updated_at } : undefined;
  return {
    ...meta, parts: live.parts, answerKeys: live.answerKeys, id: row.id, status: row.status, updatedAt: row.updated_at, attemptsCount: row.attempts_count,
    activeVersionNumber: row.active_version_number, versionHistory: row.history, workingDraft
  };
}

async function accessible(id: string, access: SalesAccess, db: DbClient) {
  const row = await repo.find(id, db);
  if (!row) throw AppError.notFound('Không tìm thấy đề thi TOEIC.');
  requireAcademicAccess(access, row);
  return row;
}

export async function list(access: SalesAccess, db: DbClient = pool) {
  return (await repo.list(access, db)).map(record);
}
export async function detail(id: string, access: SalesAccess, db: DbClient = pool) {
  return record(await accessible(id, access, db));
}

async function checkNames(id: string | null, draft: DraftInput, db: DbClient) {
  if (await repo.namesInUse(id, draft.code, draft.slug, db)) throw AppError.conflict('Mã đề hoặc đường dẫn đã được sử dụng.');
}

async function createForAuthor(input: Editable, access: SalesAccess, db: DbClient) {
  const owner = await repo.author(access.userId, db);
  if (!owner) throw AppError.forbidden();
  requireAcademicAccess(access, owner);
  await checkNames(null, input, db);
  const id = await repo.create(input, access.userId, db);
  return record((await repo.find(id, db))!);
}

export async function create(input: DraftInput, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const scale = await getAuthoringScale(undefined, tx);
    return createForAuthor({
      ...input, collectionGroup: input.collectionGroup || 'Chung', skillCategory: 'listening_reading',
      standardTotalQuestions: input.testType === 'Full Test 7 Parts' ? 200 : 50, allowPartSelection: true,
      availableDurationOptions: [15, 30, 45, 60, 90, 120], thumbnail: '', description: '',
      generalInstructions: ['Đọc kỹ hướng dẫn từng Part trước khi bắt đầu làm bài.'],
      scoreScaleVersionCode: scale?.code ?? '', parts: template(), answerKeys: {}
    }, access, tx);
  }, db);
}

function uniqueId(seen: Set<string>, value: string) {
  if (seen.has(value)) throw AppError.badRequest('Mã định danh bị trùng trong cấu trúc đề.');
  seen.add(value);
}

function prepare(input: Editable, publish: boolean) {
  // Parse into a new allowlisted tree. Server-owned status, working drafts and history never enter storage.
  const parsed = editableBody.safeParse(input);
  if (!parsed.success) throw AppError.validation('Dữ liệu đề thi không hợp lệ.', parsed.error.issues.map(issue => ({
    field: issue.path.join('.'), message: issue.message,
  })));
  const draft = parsed.data;
  if (publish && draft.skillCategory !== 'listening_reading') throw AppError.badRequest('Chỉ xuất bản đề TOEIC Listening & Reading.');
  const parts = new Map(draft.parts.map(p => [p.partNumber, p]));
  if (parts.size !== draft.parts.length) throw AppError.badRequest('Số Part bị trùng.');
  const groupIds = new Set<string>(), questionIds = new Set<string>(), optionIds = new Set<string>();
  let total = 0;
  draft.parts = template().map(defaultPart => {
    const part = parts.get(defaultPart.partNumber) ?? defaultPart;
    const n = part.partNumber;
    if (part.section !== defaultPart.section) throw AppError.badRequest('Kỹ năng không khớp với Part ' + n + '.');
    if (publish && draft.testType === 'Full Test 7 Parts' && !part.groups.length) throw AppError.badRequest('Đề đầy đủ cần câu hỏi ở cả 7 Part.');
    for (const [index, group] of part.groups.entries()) {
      uniqueId(groupIds, group.id);
      if (group.partNumber !== n) throw AppError.badRequest('Nhóm nằm sai Part.');
      group.displayOrder = index + 1;
      if (publish && !group.questions.length) throw AppError.badRequest('Nhóm câu hỏi đang trống.');
      if (publish && n >= 6 && !group.passageText && !group.imageUrl && !group.passages?.some(Boolean)) {
        throw AppError.badRequest('Part 6 và 7 cần đoạn đọc hoặc ảnh văn bản.');
      }
      for (const question of group.questions) {
        uniqueId(questionIds, question.id);
        if (question.groupId !== group.id || question.partNumber !== n) throw AppError.badRequest('Câu hỏi nằm sai Part hoặc nhóm.');
        question.questionNumber = ++total;
        question.displayOrder = total;
        for (const option of question.options) uniqueId(optionIds, option.id);
        const key = draft.answerKeys[question.id];
        if ((publish || key?.correctOptionId) && !question.options.some(o => o.id === key?.correctOptionId)) {
          throw AppError.badRequest('Chọn đáp án đúng thuộc câu ' + total + '.');
        }
        if (!publish) continue;
        const expected = n === 2 ? 'ABC' : 'ABCD';
        if (question.options.map(o => o.label).sort().join('') !== expected) throw AppError.badRequest('Phương án của câu ' + total + ' phải đủ ' + expected + '.');
        if (n >= 3 && (!question.questionText || question.options.some(o => !o.text))) throw AppError.badRequest('Thiếu nội dung câu hỏi hoặc phương án.');
        if (n <= 4 && !question.audioUrl && !group.audioUrl) throw AppError.badRequest('Câu Listening cần có âm thanh.');
        if (n === 1 && !question.imageUrl) throw AppError.badRequest('Câu Part 1 cần có ảnh.');
      }
    }
    return part;
  });
  for (const [id, key] of Object.entries(draft.answerKeys)) {
    if (id !== key.questionId || !questionIds.has(id)) throw AppError.badRequest('Đáp án không thuộc câu hỏi trong đề.');
  }
  if (publish && !total) throw AppError.badRequest('Đề chưa có câu hỏi.');
  return { draft, total };
}

function checkRevision(row: repo.RecordRow, expected?: string) {
  if (expected && expected !== row.updated_at) throw AppError.conflict('Đề đã được chỉnh sửa. Hãy mở lại bản mới nhất.');
}

export async function save(id: string, input: SaveInput, access: SalesAccess, db: DbClient = pool) {
  checkBodyId(id, input.id);
  return inTransaction(async tx => {
    await repo.lock(id, tx);
    const row = await accessible(id, access, tx);
    checkRevision(row, input.updatedAt);
    const { draft } = prepare(input, false);
    await checkNames(id, draft, tx);
    await repo.saveDraft(id, draft, row.protected, tx);
    return { saved: record((await repo.find(id, tx))!), forkedNewVersion: row.protected && !row.authoring_draft };
  }, db);
}

export async function workingDraft(id: string, discard: boolean, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    await repo.lock(id, tx);
    const row = await accessible(id, access, tx);
    if (!row.protected || Boolean(row.authoring_draft) !== discard) return record(row);
    await repo.saveDraft(id, discard ? null : current(row), true, tx);
    return record((await repo.find(id, tx))!);
  }, db);
}

export async function clone(id: string, access: SalesAccess, db: DbClient = pool) {
  return inTransaction(async tx => {
    const source = await accessible(id, access, tx);
    const { draft } = prepare(source.authoring_draft ?? current(source), false);
    const keys: Editable['answerKeys'] = {};
    for (const part of draft.parts) {
      for (const group of part.groups) {
        group.id = randomUUID();
        for (const question of group.questions) {
          const key = draft.answerKeys[question.id];
          question.id = randomUUID();
          question.groupId = group.id;
          for (const option of question.options) {
            const newId = randomUUID();
            if (key?.correctOptionId === option.id) key.correctOptionId = newId;
            option.id = newId;
          }
          if (key) keys[question.id] = { ...key, questionId: question.id };
        }
      }
    }
    const suffix = '-copy-' + randomUUID().slice(0, 8);
    return createForAuthor({
      ...draft, answerKeys: keys, code: draft.code.slice(0, 64 - suffix.length) + suffix.toUpperCase(),
      slug: draft.slug.slice(0, 200 - suffix.length).replace(/-+$/, '') + suffix, title: draft.title.slice(0, 241) + ' (Bản sao)'
    }, access, tx);
  }, db);
}

export async function changeStatus(id: string, status: Status, access: SalesAccess,
  publication?: { changeNote: string; expectedUpdatedAt?: string }, db: DbClient = pool) {
  return inTransaction(async tx => {
    await repo.lock(id, tx);
    const row = await accessible(id, access, tx);
    checkRevision(row, publication?.expectedUpdatedAt);
    if (status !== 'published') {
      if (row.status === status) return record(row);
      await repo.setStatus(id, status, tx);
    } else if (row.protected && row.version_id && (!publication || !row.authoring_draft) && row.history.some(v => v.versionId === row.version_id)) {
      // Restoring visibility uses the pinned version, including its original scoring table.
      prepare(current(row), true);
      if (!row.pinned_scoring) throw AppError.conflict('Phiên bản này thiếu bảng quy đổi điểm.');
      if (row.status === status) return record(row);
      await repo.setStatus(id, status, tx);
    } else {
      const { draft, total } = prepare(row.authoring_draft ?? current(row), true);
      const { parts, answerKeys, ...meta } = draft;
      const scale = meta.scoreScaleVersionCode && await getAuthoringScale(meta.scoreScaleVersionCode, tx);
      if (!scale) throw AppError.conflict('Chọn thang điểm Listening & Reading đang áp dụng.');
      const conversion = await getActiveConversion(scale.id, tx);
      if (!conversion) throw AppError.conflict('Thang điểm chưa có bảng quy đổi đang áp dụng.');
      await checkNames(id, meta, tx);
      const number = nextNumber(row);
      const version = await repo.insertVersion(id, number, meta, total, scale.id, conversion, access.userId,
        publication?.changeNote || 'Xuất bản phiên bản v' + number + '.', tx);
      await repo.insertContent(version, { parts, answerKeys }, tx);
      await repo.promote(id, number, meta, scale.id, tx);
    }
    return record((await repo.find(id, tx))!);
  }, db);
}
