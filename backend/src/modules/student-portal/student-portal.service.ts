import { inReadSnapshot, pool, type DbClient } from '../../config/db.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { isPermanentMediaUrl } from '../../shared/utils/media-url.ts';
import { enrollmentRows } from '../enrollments/enrollments.service.ts';
import { vietnamDay } from '../teaching-classes/teaching-classes.service.ts';
import { studentGrades, type Grade } from '../teaching-grades/teaching-grades.service.ts';
import * as repo from './student-portal.repository.ts';

const attendanceStatus: Record<string, string> = {
  Unmarked: 'none', Present: 'on', Late: 'late', Excused: 'excused', Unexcused: 'absent'
};
const partKeys = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7s', 'p7d', 'p7t'] as const;

function officialExam(grades: Grade[], examType: 'mid' | 'final') {
  const grade = grades.find(row => row.category === examType && row.totalScore !== null);
  if (!grade || grade.listeningScore === null || grade.readingScore === null) return null;
  return {
    id: grade.id, examType, examDate: grade.examDate, lcScore: grade.listeningScore,
    rcScore: grade.readingScore, totalScore: grade.totalScore, isConfirmed: true,
    parts: Object.fromEntries(partKeys.map(key => [key, grade.partBreakdown?.[key] ?? { correct: 0, total: 0 }]))
  };
}

export async function overview(userId: string, db: DbClient = pool) {
  return inReadSnapshot(async tx => {
    const profile = await repo.profile(userId, tx);
    if (!profile) throw AppError.forbidden('Không tìm thấy hồ sơ học viên của tài khoản.');
    const { student, currentClassId } = profile;
    const now = new Date();
    const referenceToday = vietnamDay(now);
    const enrollments = (await enrollmentRows(null, student.id, tx)).map(row => row.enrollment);
    const hasEnrollment = enrollments.length > 0;
    const current = enrollments.find(row => row.classId === currentClassId && ['active', 'hold', 'completed'].includes(row.status));
    const classInfo = current ? await repo.classInfo(current.classId, tx) : null;
    const assessmentGrades = hasEnrollment ? (await studentGrades(student.id, tx)).filter(row => row.totalScore !== null) : [];
    const supportRequests = hasEnrollment ? await repo.supportRequests(student.id, tx) : [];
    const classGrades = assessmentGrades.filter(row => row.classId === classInfo?.id);
    const examResults = {
      entryScore: student.entryScore, goalScore: student.goalScore,
      midTerm: officialExam(classGrades, 'mid'), finalTerm: officialExam(classGrades, 'final')
    };
    const base = { student, hasEnrollment, classInfo, enrollments, assessmentGrades, supportRequests, referenceToday };
    if (!classInfo) return { ...base, examResults, lessons: [], assignments: [], attendance: [], generalResources: [] };

    const lessonRows = await repo.lessons(classInfo.id, student.id, tx);
    const assignments = (await repo.assignments(classInfo.id, student.id, tx)).map(item => ({
      ...item, isUnlocked: item.assignedDate <= referenceToday,
      isOverdue: item.assignedDate <= referenceToday && Date.parse(item.dueDate) < now.getTime() &&
        ['todo', 'failed'].includes(item.submission.status)
    }));
    const generalResources = (await repo.resources(classInfo.id, classInfo.courseId, tx)).filter(item => isPermanentMediaUrl(item.url));
    const assignmentByLesson = new Map(assignments.map(item => [item.lessonId, item.id]));
    const lessons = lessonRows.map(({ attendanceId, teacherStatus, attendanceNote, ...lesson }) => ({
      ...lesson, resources: lesson.resources.filter(item => isPermanentMediaUrl(item.url)),
      assignmentId: assignmentByLesson.get(lesson.id)
    }));
    const attendance = lessonRows.map(lesson => ({
      id: lesson.attendanceId ?? lesson.id, lessonId: lesson.id, sessionNumber: lesson.sessionNumber,
      date: lesson.date, lessonTitle: lesson.title, lessonType: lesson.type, status: attendanceStatus[lesson.teacherStatus ?? 'Unmarked'],
      teacherStatus: lesson.teacherStatus ?? 'Unmarked', note: lesson.attendanceNote
    }));
    return { ...base, lessons, assignments, attendance, generalResources,
      examResults: { ...examResults, expectedFinalDate: lessons.find(lesson => lesson.type === 'final')?.date } };
  }, db);
}
