import type { Request, Response } from 'express';
import { salesAccess } from '../../shared/types/sales-access.ts';
import { sendSuccess } from '../../shared/utils/response.ts';
import * as students from '../academic-students/academic-students.service.ts';
import * as enrollments from '../enrollments/enrollments.service.ts';
import * as academic from './academic.service.ts';

type AcademicRequest = Request<{ id?: string }>;
const access = (req: AcademicRequest, code: string) => salesAccess(req.auth!.staffSession!, code);
export async function list(req: AcademicRequest, res: Response) {
  sendSuccess(res, await students.list(access(req, 'students.view')));
}
export async function save(req: AcademicRequest, res: Response) {
  const id = req.params.id;
  sendSuccess(res, await students.save(id, req.body, access(req, id ? 'students.update' : 'students.create')), undefined, id ? 200 : 201);
}
export async function finish(req: AcademicRequest, res: Response) {
  sendSuccess(res, await academic.finish(req.params.id!, req.body, access(req, 'students.update')));
}
export async function enroll(req: AcademicRequest, res: Response) {
  sendSuccess(res, await academic.directEnroll(req.params.id!, req.body, access(req, 'classes.assign_students')), undefined, 201);
}
export async function transfer(req: AcademicRequest, res: Response) {
  await enrollments.transfer(req.body, access(req, 'classes.transfer_students'));
  res.sendStatus(204);
}
export async function review(req: AcademicRequest, res: Response) {
  await academic.review(req.params.id!, req.body, access(req, 'sales.registrations.review'));
  res.sendStatus(204);
}
export async function queue(req: AcademicRequest, res: Response) {
  sendSuccess(res, await academic.queue(access(req, 'class-placement.view'), res.locals.query.today));
}
export async function contact(req: AcademicRequest, res: Response) {
  sendSuccess(res, await academic.logContact(req.body, access(req, 'class-placement.assign')), undefined, 201);
}
export async function confirm(req: AcademicRequest, res: Response) {
  sendSuccess(res, await academic.confirm(req.body, access(req, 'class-placement.assign')));
}
