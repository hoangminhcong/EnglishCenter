import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error.ts';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as classes from '../teaching-classes/teaching-classes.service.ts';
import * as lessons from '../teaching-sessions/teaching-sessions.service.ts';
import * as tasks from '../teaching-assignments/teaching-assignments.service.ts';
import * as marks from '../teaching-grades/teaching-grades.service.ts';
import * as overview from './teaching-overview.service.ts';

type RouteRequest = Request<{ id: string }>;
const access = (req: Request, permission: string) => salesAccess(req.auth!.staffSession!, permission);
export async function assigned(req: Request, res: Response) {
  sendSuccess(res, await classes.assigned(access(req, 'teacher.classes.view')));
}
export async function detail(req: RouteRequest, res: Response) {
  sendSuccess(res, await overview.detail(req.params.id, access(req, 'teacher.classes.view')));
}
export async function schedule(req: Request, res: Response) {
  sendSuccess(res, await overview.schedule(access(req, 'teacher.schedule.view')));
}
export async function dashboard(req: Request, res: Response) {
  sendSuccess(res, await overview.dashboard(access(req, 'teacher.dashboard.view'), res.locals.query.today));
}
export async function progress(req: Request, res: Response) {
  sendSuccess(res, await overview.progress(access(req, 'teacher.classes.view'), res.locals.query.classId));
}
export async function gradebook(req: Request, res: Response) {
  sendSuccess(res, await overview.gradebook(access(req, 'grades.view'), res.locals.query.classId, res.locals.query.category));
}
export async function createGrade(req: Request, res: Response) {
  sendSuccess(res, await marks.save(undefined, req.body, access(req, 'grades.create')), undefined, 201);
}
export async function updateGrade(req: RouteRequest, res: Response) {
  sendSuccess(res, await marks.save(req.params.id, req.body, access(req, 'grades.update')));
}
export async function plans(req: Request, res: Response) {
  sendSuccess(res, await lessons.planList(access(req, 'teaching-plan.view'), res.locals.query.classId));
}
export async function savePlan(req: RouteRequest, res: Response) {
  sendSuccess(res, await lessons.savePlan(req.params.id, req.body, access(req, 'teaching-plan.update')));
}
export async function attendance(req: RouteRequest, res: Response) {
  sendSuccess(res, await lessons.sheet(req.params.id, access(req, 'attendance.view'), res.locals.query.today));
}
export async function saveAttendance(req: Request, res: Response) {
  await lessons.saveAttendance(req.body, access(req, 'attendance.create'), access(req, 'attendance.update'));
  res.sendStatus(204);
}
export async function assignments(req: Request, res: Response) {
  sendSuccess(res, await tasks.list(access(req, 'assignments.view'), res.locals.query.classId));
}
export async function createAssignment(req: Request, res: Response) {
  sendSuccess(res, await tasks.save(undefined, req.body, access(req, 'assignments.create')), undefined, 201);
}
export async function updateAssignment(req: RouteRequest, res: Response) {
  sendSuccess(res, await tasks.save(req.params.id, req.body, access(req, 'assignments.update')));
}
export async function closeAssignment(req: RouteRequest, res: Response) {
  sendSuccess(res, await tasks.close(req.params.id, req.body.reason, access(req, 'assignments.close')));
}
export async function gradeSubmission(req: RouteRequest, res: Response) {
  sendSuccess(res, await tasks.grade(req.params.id, req.body, access(req, 'assignments.grade')));
}
export async function submit(req: RouteRequest, res: Response) {
  if (req.auth!.accountType !== 'STUDENT') throw AppError.forbidden();
  sendSuccess(res, await tasks.submit(req.params.id, req.auth!.userId, req.body));
}
