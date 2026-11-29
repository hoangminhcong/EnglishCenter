import { pool, type DbClient } from '../../config/db.ts';

type Session = { day: string; start: string; end: string; status: string; teacher: string | null };
export type Schedule = {
  id: string; class_code: string; start: string; end: string | null; days: string;
  start_time: string; end_time: string; sessions: Session[]
};
export async function schedules(ids: string[], db: DbClient = pool) {
  return (await db.query<Schedule>(`SELECT c.id,c.class_code,c.start_date::text AS start,c.end_date::text AS end,
    c.study_days AS days,c.start_time,c.end_time,coalesce((SELECT jsonb_agg(jsonb_build_object(
    'day',s.session_date,'start',s.start_time,'end',s.end_time,'status',s.status,'teacher',coalesce(s.teacher_id,c.teacher_id)) ORDER BY s.session_date)
    FROM schedule_sessions s WHERE s.class_id=c.id),'[]'::jsonb) AS sessions FROM classes c WHERE c.id=ANY($1::uuid[])`, [ids])).rows;
}
