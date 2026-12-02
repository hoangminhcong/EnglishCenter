import { pool, type DbClient } from '../../config/db.ts';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import type { ClassInput, ScheduleFilter } from './classes.schema.ts';

export type Access = { permissions: PermissionScope[] };
const accessValues = ({ permissions }: Access) => [
  permissions.some(s => s.type === 'ALL'), permissions.filter(s => s.type === 'BRANCH').flatMap(s => s.scopeIds),
];
const visible = '($1::boolean OR c.branch_id=ANY($2::uuid[]))';
const joined = `FROM classes c JOIN branches b ON b.id=c.branch_id JOIN course_catalogs k ON k.id=c.course_id`;
const live = 'c.is_active AND c.deleted_at IS NULL';
const published = `c.is_published_on_web AND c.status IN ('OPEN','UPCOMING','FULL') AND b.is_active
  AND b.deleted_at IS NULL AND b.show_in_schedule AND k.deleted_at IS NULL AND k.is_active AND k.status IN ('ACTIVE','PAUSED')`;
const basic = `c.id,c.class_code AS "classCode",c.course_id AS "courseId",b.code AS "branchId",initcap(c.study_mode) AS "studyMode",
  to_char(c.start_date,'YYYY-MM-DD') AS "startDate"`;
const label = `coalesce(c.class_type_label, CASE WHEN c.study_mode='ONLINE' THEN 'Lớp trực tuyến' ELSE 'Lớp tiêu chuẩn' END)`;
const timeSlot = `concat_ws(' – ',c.start_time,nullif(c.end_time,''))`;
const offer = `${basic},c.class_name AS "className",${label} AS "classTypeLabel",
  to_char(c.end_date,'YYYY-MM-DD') AS "endDate",c.study_days AS "studyDays",c.start_time AS "startTime",c.end_time AS "endTime",
  c.room_label AS "roomLabel",c.max_students AS "maxStudents",
  c.enrolled_students AS "enrolledStudents",to_char(c.registration_deadline,'YYYY-MM-DD') AS "registrationDeadline",
  lower(c.status) AS status,c.is_published_on_web AS "isPublishedOnWeb"`;

export async function offerings(access: Access, includeLabels: boolean, id?: string, db: DbClient = pool) {
  const extra = includeLabels ? ',k.name AS "courseName",b.name AS "branchName",greatest(0,c.max_students-c.enrolled_students) AS "remainingSeats"' : '';
  const { rows } = await db.query(`SELECT jsonb_strip_nulls(to_jsonb(item)) AS item FROM (
    SELECT ${offer}${extra} ${joined} WHERE ${live} AND ${visible} AND ($3::text IS NULL OR c.id::text=$3)
    ORDER BY c.start_date,c.class_code) item ORDER BY item."startDate",item."classCode"`, [...accessValues(access), id ?? null]);
  return rows.map(row => row.item);
}

export async function publicSchedules(filter: ScheduleFilter, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT ${basic},coalesce(nullif(k.schedule_title,''),k.name) AS "courseName",
    k.schedule_subtitle AS "courseSubtitle",b.name AS "branchName",b.short_label AS "branchShortLabel",${label} AS "classTypeLabel",
    extract(month FROM c.start_date)::int AS month,extract(year FROM c.start_date)::int AS year,
    c.study_days AS "studyDays",c.start_time AS "startTime",c.end_time AS "endTime",c.max_students AS "maxStudents",
    c.enrolled_students AS "enrolledStudents",lower(c.status) AS status,true AS "isPublished",c.created_at AS "createdAt",c.updated_at AS "updatedAt"
    ${joined} WHERE ${live} AND ${published} AND extract(month FROM c.start_date)=$1
      AND ($2::int IS NULL OR extract(year FROM c.start_date)=$2)
      AND ($3::text IS NULL OR b.code=$3) AND ($4::text IS NULL OR c.course_id::text=$4)
    ORDER BY c.start_date,c.class_code`, [filter.month, filter.year ?? null, filter.branchId ?? null, filter.courseId ?? null]);
  return rows;
}

export async function staffSchedules(access: Access, db: DbClient = pool) {
  return (await db.query(`SELECT ${basic},k.name AS "courseName",b.name AS "branchName",${label} AS "classTypeLabel",
    c.study_days AS "studyDays",${timeSlot} AS "timeSlot",c.enrolled_students AS "enrolledStudents",c.max_students AS "maxStudents",
    lower(c.status) AS status,true AS "isPublished" ${joined} WHERE ${live} AND ${published} AND ${visible}
    ORDER BY c.start_date,c.class_code`, accessValues(access))).rows;
}

export async function actualClasses(access: Access, db: DbClient = pool) {
  return (await db.query(`SELECT ${basic},k.name AS "courseName",b.name AS "branchName",
    coalesce(c.room_label,'') AS "roomLabel",c.study_days AS "scheduleDays",${timeSlot} AS "timeSlot",
    coalesce(to_char(c.end_date,'YYYY-MM-DD'),to_char(s.last_date,'YYYY-MM-DD'),'') AS "endDate",
    s.done AS "completedSessions",s.total AS "totalSessions",
    c.enrolled_students AS "enrolledCount",c.max_students AS "maxCapacity",
    CASE WHEN c.status IN ('ONGOING','COMPLETED') THEN lower(c.status) ELSE 'upcoming' END AS status
    ${joined} CROSS JOIN LATERAL (SELECT count(*)::int AS total,max(ss.session_date) AS last_date,
      count(*) FILTER (WHERE ss.status='COMPLETED')::int AS done
      FROM schedule_sessions ss
      WHERE ss.class_id=c.id AND ss.status<>'CANCELLED') s
    WHERE ${live} AND c.status<>'CANCELLED' AND ${visible} ORDER BY c.start_date,c.class_code`, accessValues(access))).rows;
}

export async function lockClass(id: string, access: Access, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string; course_id: string; seats: number; syllabus_version_id: string | null }>(
    `SELECT c.id,c.course_id,c.enrolled_students AS seats,c.syllabus_version_id FROM classes c
     WHERE c.id::text=$3 AND ${live} AND ${visible} FOR UPDATE OF c`, [...accessValues(access), id]);
  return rows[0];
}

export async function courseRef(id: string, db: DbClient = pool) {
  return (await db.query<{ id: string; name: string; sessions_count: number | null }>(
    `SELECT id,name,sessions_count FROM course_catalogs WHERE id::text=$1 AND is_active
     AND deleted_at IS NULL AND status IN ('ACTIVE','PAUSED') FOR SHARE`, [id])).rows[0];
}

export async function branchRef(code: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>('SELECT id FROM branches WHERE code=$1 AND deleted_at IS NULL AND is_active FOR SHARE', [code])).rows[0]?.id;
}

type Lesson = { sessionNumber: number; activityType: string; topicTitle: string };
export async function syllabus(courseId: string, pinnedId: string | null | undefined, db: DbClient = pool) {
  // An existing class keeps its version, including a class opened before a syllabus existed.
  if (pinnedId === null) return undefined;
  return (await db.query<{ id: string; sessions: Lesson[] }>(`SELECT id,sessions FROM course_syllabus_versions
    WHERE course_id=$1 AND (CASE WHEN $2::uuid IS NULL THEN status='ACTIVE' ELSE id=$2 END)
    ORDER BY updated_at DESC,id LIMIT 1`, [courseId, pinnedId ?? null])).rows[0];
}

export async function save(id: string | undefined, input: ClassInput, branchId: string,
  syllabusId: string | null, db: DbClient = pool) {
  const params = [input.classCode,input.className,input.courseId,branchId,syllabusId,input.studyMode.toUpperCase(),
    input.startDate,input.endDate ?? null,input.studyDays,input.startTime,input.endTime,input.roomLabel || null,
    input.maxStudents,input.status.toUpperCase(),input.isPublishedOnWeb];
  const sql = id ? `UPDATE classes SET class_code=$1,class_name=$2,course_id=$3,branch_id=$4,
    syllabus_version_id=$5,study_mode=$6,start_date=$7,end_date=$8,study_days=$9,start_time=$10,end_time=$11,
    room_label=$12,max_students=$13,status=$14,is_published_on_web=$15 WHERE id=$16`
    : `INSERT INTO classes (class_code,class_name,course_id,branch_id,syllabus_version_id,study_mode,
      start_date,end_date,study_days,start_time,end_time,room_label,max_students,status,is_published_on_web)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`;
  if (id) params.push(id);
  return (await db.query<{ id: string }>(sql + ' RETURNING id', params)).rows[0]!.id;
}

// Lịch chỉ cập nhật những buổi còn có thể thay đổi.
const editableLesson = `s.status IN ('SCHEDULED','CANCELLED') AND s.session_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

export type ScheduledLesson = { number: number; week: number; date: string; activity: string; title: string };

export async function syncSessions(id: string, lessons: ScheduledLesson[], input: ClassInput, db: DbClient = pool) {
  await db.query(`UPDATE schedule_sessions s SET status='CANCELLED' WHERE s.class_id=$1 AND s.session_number>$2
    AND s.status='SCHEDULED' AND ${editableLesson}`, [id, lessons.length]);
  if (!lessons.length) return;
  await db.query(`INSERT INTO schedule_sessions AS s
    (class_id,session_number,week_index,session_date,start_time,end_time,room_label,activity_type,official_title)
    SELECT $1,l.number,l.week,l.date,$2,$3,$4,l.activity,l.title FROM jsonb_to_recordset($5)
      AS l(number int,week int,date date,activity text,title text)
    ON CONFLICT (class_id,session_number) DO UPDATE SET week_index=excluded.week_index,
      session_date=excluded.session_date,start_time=excluded.start_time,end_time=excluded.end_time,room_label=excluded.room_label,
      activity_type=excluded.activity_type,official_title=excluded.official_title,status='SCHEDULED'
    WHERE ${editableLesson}`, [id, input.startTime, input.endTime, input.roomLabel || null, JSON.stringify(lessons)]);
}

export async function hasSessionsOutsideDates(id: string, input: ClassInput, db: DbClient = pool) {
  return (await db.query(`SELECT 1 FROM schedule_sessions WHERE class_id=$1 AND status<>'CANCELLED'
    AND (session_date<$2::date OR session_date>$3::date) LIMIT 1`, [id, input.startDate, input.endDate ?? null])).rowCount === 1;
}
