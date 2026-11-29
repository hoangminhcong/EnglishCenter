import { pool, type DbClient } from '../../config/db.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';
import * as classes from '../teaching-classes/teaching-classes.service.ts';
import * as lessons from '../teaching-sessions/teaching-sessions.service.ts';
import * as tasks from '../teaching-assignments/teaching-assignments.service.ts';
import * as marks from '../teaching-grades/teaching-grades.service.ts';
import * as requests from '../teaching-requests/teaching-requests.service.ts';

const round = (n: number) => Math.round(n * 10) / 10;
function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}
const memberKey = (row: { classId: string; studentId: string }) => row.classId + '/' + row.studentId;
function average(grades: marks.Grade[], categories: string[], percent = false) {
  const values = grades.filter(g => categories.includes(g.category) && g.totalScore !== null && (!percent || g.maxTotalScore > 0));
  return values.length ? round(values.reduce((sum, g) => sum + (percent ? 100 * g.totalScore! / g.maxTotalScore : g.totalScore!), 0) / values.length) : null;
}
function weighted(grades: marks.Grade[]) {
  const homeworkPercent = average(grades, ['homework'], true), quizRegularPercent = average(grades, ['quiz', 'regular'], true);
  const midPercent = average(grades, ['mid'], true), finalPercent = average(grades, ['final'], true);
  const mock = average(grades, ['toeic_mock']);
  const buckets = [homeworkPercent, quizRegularPercent, midPercent, finalPercent];
  const weights = [15, 15, 30, 40];
  let weight = 0, sum = 0, gradedBucketsCount = 0;
  buckets.forEach((score, i) => {
    if (score === null) return;
    gradedBucketsCount++;
    weight += weights[i]!;
    sum += score * weights[i]!;
  });
  const completionState = !weight ? 'none' : weight === 100 ? 'complete' : 'partial';
  return { homeworkPercent, quizRegularPercent, midPercent, finalPercent, toeicMockScore: mock === null ? null : Math.round(mock),
    weightedAveragePercent: weight ? round(sum / weight) : null, gradedBucketsCount, totalBucketsCount: 4, completionState,
    completionLabel: completionState === 'none' ? 'Chưa có điểm' : completionState === 'partial' ? 'Tạm tính (còn thiếu đầu điểm)' : 'Đủ đầu điểm' };
}
type ClassInfo = { id: string; classCode: string; courseName: string };
async function learningData(items: ClassInfo[], db: DbClient) {
  const ids = items.map(c => c.id);
  const [members, grades, attendance, assignments, submissions] = await Promise.all([
    classes.members(ids, db), marks.list(ids, db), lessons.entries(ids, undefined, db), tasks.assignments(ids, db), tasks.submissions(ids, db)
  ]);
  const byClass = new Map(items.map(c => [c.id, c]));
  const gradesByMember = groupBy(grades, memberKey);
  const attendanceByMember = groupBy(attendance.filter(e => e.status !== 'Unmarked'), e => e.classId + '/' + e.studentId);
  const tasksByClass = groupBy(assignments, a => a.classId);
  const submissionsByMember = groupBy(submissions, s => s.classId + '/' + s.studentId);
  const rows = members.map(({ student, classId }) => {
    const { classCode, courseName } = byClass.get(classId)!;
    const key = memberKey({ classId, studentId: student.id });
    const owned = gradesByMember.get(key) ?? [];
    const summary = { studentId: student.id, studentCode: student.studentCode, studentName: student.fullName, classId, classCode, ...weighted(owned) };
    const entries = attendanceByMember.get(key) ?? [];
    const count = (status: string) => entries.filter(e => e.status === status).length;
    const presentCount = count('Present'), lateCount = count('Late'), excusedCount = count('Excused'), unexcusedCount = count('Unexcused');
    const attendanceRatePercent = entries.length ? Math.round(100 * (presentCount + lateCount) / entries.length) : null;
    const targeted = new Set((tasksByClass.get(classId) ?? []).filter(a =>
      a.targetScope === 'whole_class' || a.targetStudentIds.includes(student.id)).map(a => a.id));
    const submittedOrGradedCount = (submissionsByMember.get(key) ?? []).filter(s => targeted.has(s.assignmentId)
      && ['Submitted', 'LateSubmitted', 'Grading', 'Graded'].includes(s.status)).length;
    const assignedCount = targeted.size, missingCount = assignedCount - submittedOrGradedCount;
    const assignmentCompletionPercent = assignedCount ? Math.round(100 * submittedOrGradedCount / assignedCount) : null;
    const midScore = average(owned, ['mid']);
    const supportReasons: string[] = [];
    if (attendanceRatePercent !== null && attendanceRatePercent < 80) supportReasons.push(`Chuyên cần thấp (${attendanceRatePercent}%)`);
    if (unexcusedCount >= 2) supportReasons.push(`Vắng không phép ${unexcusedCount} buổi`);
    if (assignmentCompletionPercent !== null && assignmentCompletionPercent < 70) supportReasons.push(`Hoàn thành bài tập thấp (${assignmentCompletionPercent}%)`);
    if (midScore !== null && midScore < student.entryScore.total) supportReasons.push('Điểm giữa khóa thấp hơn điểm đầu vào');
    const progress = { student, classId, classCode, courseName, markedSessionsCount: entries.length, presentCount, lateCount, excusedCount,
      unexcusedCount, attendanceRatePercent, assignedCount, submittedOrGradedCount, missingCount, assignmentCompletionPercent,
      homeworkScore: average(owned, ['homework']), quizScore: average(owned, ['quiz']), regularScore: average(owned, ['regular']),
      processAveragePercent: average(owned, ['homework', 'quiz', 'regular'], true), midScore, finalScore: average(owned, ['final']),
      toeicMockScore: summary.toeicMockScore, weightedAveragePercent: summary.weightedAveragePercent, needsSupport: !!supportReasons.length, supportReasons };
    return { summary, progress };
  });
  return { members, grades, attendance, assignments, submissions, rows };
}
export async function progress(access: SalesAccess, classId?: string, db: DbClient = pool) {
  const data = await learningData(await classes.offerings(access, classId, db), db);
  return data.rows.map(r => r.progress);
}
export async function gradebook(access: SalesAccess, classId?: string, category?: string, db: DbClient = pool) {
  const items = await classes.offerings(access, classId, db);
  const ids = items.map(c => c.id);
  const [grades, members, auditLogs] = await Promise.all([marks.list(ids, db), classes.members(ids, db), marks.audits(ids, db)]);
  const byId = new Map(items.map(c => [c.id, c.classCode]));
  const byMember = groupBy(grades, memberKey);
  const studentSummaries = members.map(({ classId, student }) => ({ classId, classCode: byId.get(classId), studentId: student.id,
    studentCode: student.studentCode, studentName: student.fullName, ...weighted(byMember.get(memberKey({ classId, studentId: student.id })) ?? []) }));
  return { grades: category ? grades.filter(g => g.category === category) : grades, studentSummaries, auditLogs };
}
export async function detail(id: string, access: SalesAccess, db: DbClient = pool) {
  const [classInfo] = await classes.assigned(access, id, db);
  const [data, sessions, teachingPlans] = await Promise.all([learningData([classInfo], db), lessons.sessions([id], db), lessons.plans([id], db)]);
  return { classInfo, students: data.members.map(m => m.student), sessions, teachingPlans, assignments: data.assignments,
    grades: data.grades, progressRows: data.rows.map(r => r.progress) };
}
export async function dashboard(access: SalesAccess, today = classes.vietnamDay(), db: DbClient = pool) {
  const assignedClasses = await classes.assigned(access, undefined, db);
  const ids = assignedClasses.map(c => c.id);
  const [data, sessions] = await Promise.all([learningData(assignedClasses, db), lessons.sessions(ids, db)]);
  const todaySessions = sessions.filter(s => s.sessionDate === today), upcoming = sessions.filter(s => s.sessionDate > today);
  const membersByClass = groupBy(data.members, r => r.classId);
  const markedBySession = groupBy(data.attendance.filter(e => e.status !== 'Unmarked'), e => e.sessionId);
  const unmarkedSessions = sessions.filter(s => s.sessionDate <= today).flatMap(s => {
    const members = membersByClass.get(s.classId) ?? [];
    const marked = new Set((markedBySession.get(s.id) ?? []).map(e => e.studentId));
    const unmarkedCount = members.filter(m => !marked.has(m.student.id)).length;
    return unmarkedCount ? [{ ...s, unmarkedCount, totalStudents: members.length }] : [];
  });
  const tasksById = new Map(data.assignments.map(a => [a.id, a]));
  const pendingSubmissions = data.submissions.filter(s => ['Submitted','LateSubmitted','Grading'].includes(s.status)).map(s => {
    const a = tasksById.get(s.assignmentId)!;
    return { ...s, assignmentCode: a.code, assignmentTitle: a.title, classCode: a.classCode, dueAt: a.dueAt };
  });
  const threshold = new Date(Date.parse(today) - 2 * 86400000).toISOString().slice(0, 10);
  const overdueGradingCount = pendingSubmissions.filter(s => classes.vietnamDay(new Date(s.dueAt)) < today
    || (s.submittedAt && classes.vietnamDay(new Date(s.submittedAt)) <= threshold)).length;
  const studentsNeedingSupport = data.rows.filter(r => r.progress.needsSupport).map(r => r.progress);
  return { kpis: { assignedClassesCount: ids.length, todaySessionsCount: todaySessions.length, upcomingSessionsCount: upcoming.length,
    ungradedSubmissionsCount: pendingSubmissions.length, overdueGradingCount, studentsNeedingSupportCount: studentsNeedingSupport.length,
    unmarkedSessionsCount: unmarkedSessions.length }, assignedClasses, todaySessions, upcomingSessions: upcoming.slice(0, 6),
    unmarkedSessions, pendingSubmissions, studentsNeedingSupport };
}
export async function schedule(access: SalesAccess, db: DbClient = pool) {
  const mine = await classes.offerings(access, undefined, db);
  const [mySessions, workspace] = await Promise.all([lessons.sessions(mine.map(c => c.id), db), requests.workspace(access, db)]);
  return { mySessions, ...workspace };
}
