import { AppError } from '../../shared/errors/app-error.ts';
import type { ExamAttempt, ExamProgress } from '../../shared/types/exam-session.ts';
import type { PublicTest } from '../test-catalog/test-catalog.service.ts';

type Part = PublicTest['parts'][number];
type AudioStates = ExamAttempt['audioStates'];

function listeningSteps(parts: Part[]) {
  return parts.filter(p => p.section === 'listening').flatMap(part => part.questionGroups.flatMap(group => {
    const groupAudio = group.audioUrl || group.stimulus.find(block => block.type === 'audio')?.url;
    if (groupAudio) return [{ key: group.audioGroupId, url: groupAudio, part: part.partNumber, questions: group.questions }];
    return group.questions.map(q => ({
      key: q.id, url: q.audioUrl || q.content.find(block => block.type === 'audio')?.url || '',
      part: part.partNumber, questions: [q]
    }));
  }));
}
export function initialAudio(parts: Part[]) {
  const states: AudioStates = {};
  for (const step of listeningSteps(parts)) {
    if (step.url) states[step.key] = { audioGroupId: step.key, partNumber: step.part, audioUrl: step.url, status: 'NOT_PLAYED' };
  }
  return states;
}

export function advance(attempt: ExamAttempt, examParts: Part[], patch: ExamProgress, now: Date) {
  const parts = examParts.filter(p => attempt.selectedParts.includes(p.partNumber));
  const questions = new Map(parts.flatMap(p => p.questionGroups.flatMap(g => g.questions.map(q => [q.id, q] as const))));
  const steps = listeningSteps(parts);
  const pending = steps.find(step => {
    const status = attempt.audioStates[step.key]?.status;
    return status && status !== 'LOCKED' && status !== 'COMPLETED';
  });
  const next = structuredClone(attempt);
  const iso = now.toISOString();

  function navigate(number: number, id: string | undefined, confirm: boolean) {
    const part = parts.find(p => p.partNumber === number);
    const question = id ? questions.get(id) : part?.questionGroups[0]?.questions[0];
    if (!part || !question || question.partNumber !== number) throw AppError.badRequest('Câu hỏi không thuộc Part đã chọn.');
    if (part.section === 'reading' && pending) throw AppError.conflict('Cần hoàn thành Listening trước khi vào Reading.');
    if (part.section === 'listening' && (!pending || !pending.questions.some(q => q.id === question.id))) {
      throw AppError.conflict('Cần làm các nhóm Listening theo thứ tự.');
    }
    if (confirm && !next.introducedParts.includes(number)) next.introducedParts.push(number);
    next.currentPartNumber = number;
    next.currentQuestionId = question.id;
    next.currentStage = next.introducedParts.includes(number) ? 'questions' : 'part_intro';
    if (next.currentStage === 'part_intro') next.timerPausedAt ??= iso;
    else if (next.timerPausedAt) {
      const pause = Math.max(0, now.getTime() - Date.parse(next.timerPausedAt));
      next.deadlineAt = new Date(Date.parse(next.deadlineAt) + pause).toISOString();
      delete next.timerPausedAt;
    }
  }

  if ('action' in patch) {
    navigate(patch.partNumber, patch.firstQuestionId, true);
    next.listeningJustCompletedNotice = false;
    return next;
  }
  if ('audioGroupId' in patch) {
    const state = next.audioStates[patch.audioGroupId];
    if (!state) throw AppError.badRequest('Nhóm âm thanh không thuộc lượt thi.');
    const target = patch.status === 'COMPLETED' ? 'LOCKED' : patch.status;
    if (target === state.status) return next;
    if (!pending || pending.key !== state.audioGroupId || attempt.currentStage !== 'questions' ||
      !pending.questions.some(q => q.id === attempt.currentQuestionId)) throw AppError.conflict('Nhóm âm thanh chưa được mở.');
    if (target === 'PLAYING' && state.status === 'NOT_PLAYED') {
      state.status = target;
      state.startedAt = iso;
      return next;
    }
    if (target !== 'LOCKED' || state.status !== 'PLAYING') throw AppError.conflict('Không thể đổi trạng thái phát này.');
    state.status = target;
    state.completedAt = iso;
    const following = steps.slice(steps.indexOf(pending) + 1).find(step => step.url);
    next.listeningCompleted = !following;
    const followingPart = following?.part ?? parts.find(p => p.section === 'reading')?.partNumber;
    if (followingPart) {
      next.currentPartNumber = followingPart;
      next.currentQuestionId = following?.questions[0]?.id ?? parts.find(p => p.partNumber === followingPart)?.questionGroups[0]?.questions[0]?.id;
      next.currentStage = next.introducedParts.includes(followingPart) ? 'questions' : 'part_intro';
      if (next.currentStage === 'part_intro') next.timerPausedAt = iso;
      next.listeningJustCompletedNotice = !following;
    }
    return next;
  }
  if (patch.currentPartNumber !== undefined || patch.currentQuestionId || patch.currentStage) {
    const number = patch.currentPartNumber ?? attempt.currentPartNumber;
    navigate(number, patch.currentQuestionId ?? (number === attempt.currentPartNumber ? attempt.currentQuestionId : undefined), false);
  }
  if ((patch.currentStage && patch.currentStage !== next.currentStage) ||
    (patch.introducedParts && (patch.introducedParts.length !== next.introducedParts.length ||
      patch.introducedParts.some(n => !next.introducedParts.includes(n)))) ||
    (patch.listeningCompleted !== undefined && patch.listeningCompleted !== next.listeningCompleted)) {
    throw AppError.conflict('Trạng thái Part không khớp tiến độ đã lưu.');
  }
  for (const [id, optionId] of Object.entries(patch.answers ?? {})) {
    const question = questions.get(id);
    if (!question?.options.some(o => o.id === optionId)) throw AppError.badRequest('Lựa chọn không thuộc câu hỏi của lượt thi.');
    if (next.answers[id] === optionId) continue;
    if (next.currentStage !== 'questions' || !next.introducedParts.includes(question.partNumber) ||
      (question.partNumber <= 4 && !pending?.questions.some(q => q.id === id))) {
      throw AppError.conflict('Câu hỏi chưa mở hoặc đã kết thúc.');
    }
    next.answers[id] = optionId;
  }
  if (patch.flaggedQuestionIds) {
    if (patch.flaggedQuestionIds.some(id => !questions.has(id))) throw AppError.badRequest('Cờ đánh dấu nằm ngoài lượt thi.');
    next.flaggedQuestionIds = [...new Set(patch.flaggedQuestionIds)];
  }
  if (patch.listeningJustCompletedNotice === false) next.listeningJustCompletedNotice = false;
  return next;
}
