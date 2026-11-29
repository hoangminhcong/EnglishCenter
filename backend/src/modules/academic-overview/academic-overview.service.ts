import { pool, type DbClient } from '../../config/db.ts';
import type { SalesAccess } from '../../shared/types/sales-access.ts';
import * as classes from '../classes/classes.service.ts';
import * as academic from '../academic/academic.service.ts';
import * as requests from '../academic-requests/academic-requests.service.ts';
import * as students from '../academic-students/academic-students.service.ts';
import { studentGrades } from '../teaching-grades/teaching-grades.service.ts';
import { enrollmentRows } from '../enrollments/enrollments.service.ts';
import * as teaching from '../teaching-requests/teaching-requests.service.ts';
import * as repo from './academic-overview.repository.ts';

const classAccess = (a: SalesAccess): classes.Access => ({ userId: a.userId, departmentId: a.departmentId, permissions: a.scopes });
export async function detail(id: string, access: SalesAccess, db: DbClient = pool) {
  const classInfo = await classes.academicOffering(id, classAccess(access), db);
  const [roster, transferHistory, teachingRequests] = await Promise.all([
    enrollmentRows(id, null, db), repo.transfers([id], undefined, null, db), teaching.list(access, id, db)
  ]);
  return { classInfo, roster, transferHistory, teachingRequests };
}
export async function studentDetail(id: string, access: SalesAccess, db: DbClient = pool) {
  const student = await students.student(id, access, false, db);
  const [records, transferHistory, academicRequests, gradesReadOnly] = await Promise.all([
    enrollmentRows(null, id, db), repo.transfers([], undefined, id, db), requests.forStudent(id, access, db), studentGrades(id, db)
  ]);
  return { student, enrollments: records.map(r => r.enrollment), transferHistory, academicRequests, gradesReadOnly };
}
export async function dashboard(access: SalesAccess, today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()),
  db: DbClient = pool) {
  const [offerings, placement, studentCounts, allRequests, pendingTeachingRequestsCount] = await Promise.all([
    classes.offerings(classAccess(access), true, db), academic.placementData(access, today, true, db),
    repo.studentCounts(access, db), requests.list(access, db), teaching.pendingCount(access, db)
  ]);
  const active = offerings.filter(c => c.status !== 'completed' && c.status !== 'cancelled');
  const upcoming = active.filter(c => c.startDate >= today);
  const nearCapacityClasses = active.filter(c => c.remainingSeats <= 6).sort((a, b) => a.remainingSeats - b.remainingSeats).slice(0, 6);
  const pendingRequests = allRequests.filter(r => r.status === 'Pending' || r.status === 'Reviewing');
  const pendingSalesRegistrationsCount = placement.pendingRegistrations.length;
  const counts = new Map(studentCounts.map(r => [r.status, r.count]));
  const completedStudentsCount = counts.get('completed') ?? 0;
  const droppedStudentsCount = counts.get('dropped') ?? 0;
  const transfers = await repo.transfers(offerings.map(c => c.id), 6, null, db);
  const recentActivities = [
    ...transfers.map(t => ({ id: 'act-trf-' + t.id, occurredAt: t.transferredAt, actorName: t.transferredByName,
      summary: `Chuyển lớp ${t.studentName} từ ${t.fromClassCode} đến ${t.toClassCode}` })),
    ...placement.contactLogs.map(l => ({ id: 'act-pcl-' + l.id, occurredAt: l.contactedAt, actorName: l.contactedByName,
      summary: `Liên hệ xếp lớp ${l.studentOrLeadName} – ${l.resultSummary}` })),
    ...allRequests.map(r => ({ id: 'act-req-' + r.id, occurredAt: r.reviewedAt ?? r.submittedAt,
      actorName: r.reviewedByName ?? r.studentName, summary: `Đơn ${r.requestCode} (${r.studentName}) – ${r.status}` }))
  ].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime() || a.id.localeCompare(b.id)).slice(0, 6);
  return { kpis: { totalStudentsCount: studentCounts.reduce((sum, r) => sum + r.count, 0), studyingStudentsCount: counts.get('studying') ?? 0,
    activeClassesCount: active.length, totalClassesCount: offerings.length, waitingPlacementCount: placement.candidates.length,
    holdStudentsCount: counts.get('hold') ?? 0, completedStudentsCount, droppedStudentsCount,
    droppedOrCompletedCount: droppedStudentsCount + completedStudentsCount, pendingRequestsCount: pendingRequests.length + pendingTeachingRequestsCount,
    pendingSalesRegistrationsCount, upcomingClassesCount: upcoming.length }, waitingPlacementItems: placement.candidates.slice(0, 6),
    upcomingClasses: upcoming.slice(0, 6), nearCapacityClasses, pendingRequests, pendingTeachingRequestsCount, pendingSalesRegistrationsCount, recentActivities };
}
