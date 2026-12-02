import { pool, type DbClient } from '../../config/db.ts';
import type { PermissionScope } from '../../shared/types/permission-scope.ts';
import type { ClassInput, ScheduleFilter } from './classes.schema.ts';

export type Access = { permissions: PermissionScope[]; userId: string; departmentId: string };
const accessValues = ({ permissions, userId, departmentId }: Access) => [
  permissions.some(s => s.type === 'ALL'), permissions.filter(s => s.type === 'BRANCH').flatMap(s => s.scopeIds),
  permissions.some(s => s.type === 'OWN') ? userId : null,
  permissions.some(s => s.type === 'TEAM') ? departmentId : null,
];
const visible = '($1::boolean OR c.branch_id=ANY($2::uuid[]) OR t.user_id=$3::uuid OR t.department_id=$4::uuid)';
const joined = `FROM classes c JOIN branches b ON b.id=c.branch_id JOIN course_catalogs k ON k.id=c.course_id
  LEFT JOIN employee_profiles t ON t.id=c.teacher_id
  CROSS JOIN LATERAL (SELECT count(DISTINCT e.student_id)::int AS seats FROM enrollments e WHERE e.class_id=c.id
    AND e.status IN ('ACTIVE','HOLD') AND e.is_active AND e.deleted_at IS NULL) roster`;
const live = 'c.is_active AND c.deleted_at IS NULL';
const published = `c.is_published_on_web AND c.status IN ('OPEN','UPCOMING','FULL') AND b.is_active
  AND b.deleted_at IS NULL AND b.show_in_schedule AND k.deleted_at IS NULL AND k.is_active AND k.status IN ('ACTIVE','PAUSED')`;
const basic = `c.id,c.class_code AS "classCode",c.course_id AS "courseId",b.code AS "branchId",initcap(c.study_mode) AS "studyMode",
  to_char(c.start_date,'YYYY-MM-DD') AS "startDate"`;
const label = `coalesce(c.class_type_label, CASE WHEN c.study_mode='ONLINE' THEN 'Lớp trực tuyến' ELSE 'Lớp tiêu chuẩn' END)`;
const timeSlot = `concat_ws(' – ',c.start_time,nullif(c.end_time,''))`;
const offer = `${basic},c.class_name AS "className",${label} AS "classTypeLabel",
  to_char(c.end_date,'YYYY-MM-DD') AS "endDate",c.study_days AS "studyDays",c.start_time AS "startTime",c.end_time AS "endTime",
  t.user_id AS "teacherId",t.full_name AS "teacherName",c.room_label AS "roomLabel",c.max_students AS "maxStudents",
  roster.seats AS "enrolledStudents",to_char(c.registration_deadline,'YYYY-MM-DD') AS "registrationDeadline",
  lower(c.status) AS status,c.is_published_on_web AS "isPublishedOnWeb"`;

export async function offerings(access: Access, academic: boolean, id?: string, db: DbClient = pool) {
  const extra = academic ? ',k.name AS "courseName",b.name AS "branchName",greatest(0,c.max_students-roster.seats) AS "remainingSeats"' : '';
  const { rows } = await db.query(`SELECT jsonb_strip_nulls(to_jsonb(item)) AS item FROM (
    SELECT ${offer}${extra} ${joined} WHERE ${live} AND ${visible} AND ($5::text IS NULL OR c.id::text=$5)
    ORDER BY c.start_date,c.class_code) item ORDER BY item."startDate",item."classCode"`, [...accessValues(access), id ?? null]);
  return rows.map(row => row.item);
}

export async function unassigned(access: Access, db: DbClient = pool) {
  return (await db.query(`SELECT jsonb_strip_nulls(to_jsonb(item)) AS data FROM (
    SELECT ${offer},k.name AS "courseName",b.name AS "branchName" ${joined} WHERE ${live}
    AND c.teacher_id IS NULL AND c.status IN ('OPEN','UPCOMING')
    AND ($1::boolean OR c.branch_id=ANY($2::uuid[]) OR $3::uuid IS NOT NULL OR $4::uuid IS NOT NULL)) item
    ORDER BY item."startDate",item."classCode"`, accessValues(access))).rows.map(r => r.data);
}
export async function publicSchedules(filter: ScheduleFilter, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT ${basic},coalesce(nullif(k.schedule_title,''),k.name) AS "courseName",
    k.schedule_subtitle AS "courseSubtitle",b.name AS "branchName",b.short_label AS "branchShortLabel",${label} AS "classTypeLabel",
    extract(month FROM c.start_date)::int AS month,extract(year FROM c.start_date)::int AS year,
    c.study_days AS "studyDays",c.start_time AS "startTime",c.end_time AS "endTime",c.max_students AS "maxStudents",
    roster.seats AS "enrolledStudents",lower(c.status) AS status,true AS "isPublished",c.created_at AS "createdAt",c.updated_at AS "updatedAt"
    ${joined} WHERE ${live} AND ${published} AND extract(month FROM c.start_date)=$1
      AND ($2::int IS NULL OR extract(year FROM c.start_date)=$2)
      AND ($3::text IS NULL OR b.code=$3) AND ($4::text IS NULL OR c.course_id::text=$4)
    ORDER BY c.start_date,c.class_code`, [filter.month, filter.year ?? null, filter.branchId ?? null, filter.courseId ?? null]);
  return rows;
}

export async function publicScheduleReferences(month: number, db: DbClient = pool) {
  const { rows } = await db.query(`SELECT r.id,b.code AS "branchId",r.month,r.day,
    coalesce(nullif(k.schedule_title,''),k.name) AS "courseName",k.schedule_subtitle AS "courseSubtitle",
    r.class_label AS "classTypeLabel",r.study_days AS "studyDays",r.time_label AS "timeLabel"
    FROM opening_schedule_references r JOIN course_catalogs k ON k.id=r.course_id
    LEFT JOIN branches b ON b.id=r.branch_id
    WHERE r.month=$1 AND k.is_active AND k.deleted_at IS NULL AND k.status IN ('ACTIVE','PAUSED')
      AND (r.branch_id IS NULL OR (b.is_active AND b.deleted_at IS NULL AND b.show_in_schedule))
    ORDER BY r.day,k.display_order,r.time_label,r.class_label,r.id`, [month]);
  return rows;
}

export async function staffSchedules(access: Access, db: DbClient = pool) {
  return (await db.query(`SELECT ${basic},k.name AS "courseName",b.name AS "branchName",${label} AS "classTypeLabel",
    c.study_days AS "studyDays",${timeSlot} AS "timeSlot",roster.seats AS "enrolledStudents",c.max_students AS "maxStudents",
    lower(c.status) AS status,true AS "isPublished" ${joined} WHERE ${live} AND ${published} AND ${visible}
    ORDER BY c.start_date,c.class_code`, accessValues(access))).rows;
}

export async function actualClasses(access: Access, db: DbClient = pool) {
  return (await db.query(`SELECT ${basic},k.name AS "courseName",b.name AS "branchName",
    coalesce(t.full_name,'Chưa phân công GV') AS "teacherName",coalesce(t.employee_code,'') AS "teacherCode",
    coalesce(c.room_label,'') AS "roomLabel",c.study_days AS "scheduleDays",${timeSlot} AS "timeSlot",
    coalesce(to_char(c.end_date,'YYYY-MM-DD'),to_char(s.last_date,'YYYY-MM-DD'),'') AS "endDate",
    s.done AS "completedSessions",s.total AS "totalSessions",
    roster.seats AS "enrolledCount",c.max_students AS "maxCapacity",
    coalesce((SELECT round(100.0 * count(*) FILTER (WHERE status IN ('PRESENT','LATE')) / nullif(count(*),0))::int
      FROM attendance_records WHERE class_id=c.id AND status<>'UNMARKED'),0) AS "attendanceRatePercent",
    coalesce((SELECT round(100.0 * count(*) FILTER (WHERE status<>'NOT_SUBMITTED') / nullif(count(*),0))::int
      FROM assignment_submissions WHERE class_id=c.id),0) AS "homeworkCompletionPercent",
    CASE WHEN c.status IN ('ONGOING','COMPLETED') THEN lower(c.status) ELSE 'upcoming' END AS status
    ${joined} CROSS JOIN LATERAL (SELECT count(*)::int AS total,max(ss.session_date) AS last_date,
      count(*) FILTER (WHERE ss.status='COMPLETED' OR p.status='COMPLETED')::int AS done
      FROM schedule_sessions ss LEFT JOIN teaching_session_plans p ON p.session_id=ss.id
      WHERE ss.class_id=c.id AND ss.status<>'CANCELLED') s
    WHERE ${live} AND c.status<>'CANCELLED' AND ${visible} ORDER BY c.start_date,c.class_code`, accessValues(access))).rows;
}

export async function lockClass(id: string, access: Access, db: DbClient = pool) {
  const { rows } = await db.query<{ id: string; course_id: string; syllabus_version_id: string | null }>(
    `SELECT c.id,c.course_id,c.syllabus_version_id FROM classes c LEFT JOIN employee_profiles t ON t.id=c.teacher_id
     WHERE c.id::text=$5 AND ${live} AND ${visible} FOR UPDATE OF c`, [...accessValues(access), id]);
  if (!rows[0]) return undefined;
  // Count in a fresh snapshot after obtaining the class lock, including any enrollment just committed.
  const counts = await db.query<{ seats: number }>(`SELECT count(DISTINCT student_id)::int AS seats FROM enrollments
    WHERE class_id=$1 AND status IN ('ACTIVE','HOLD') AND is_active AND deleted_at IS NULL`, [id]);
  return { ...rows[0], seats: counts.rows[0]!.seats };
}

export async function courseRef(id: string, db: DbClient = pool) {
  return (await db.query<{ id: string; name: string; sessions_count: number | null }>(
    `SELECT id,name,sessions_count FROM course_catalogs WHERE id::text=$1 AND is_active
     AND deleted_at IS NULL AND status IN ('ACTIVE','PAUSED') FOR SHARE`, [id])).rows[0];
}

export async function branchRef(code: string, db: DbClient = pool) {
  return (await db.query<{ id: string }>('SELECT id FROM branches WHERE code=$1 AND deleted_at IS NULL AND is_active FOR SHARE', [code])).rows[0]?.id;
}

export async function lockTeacher(userId: string, db: DbClient = pool) {
  // Serializes assignment checks for different classes sharing the same teacher.
  return (await db.query<{ id: string; user_id: string; department_id: string; branch_id: string }>(
    `SELECT e.id,e.user_id,e.department_id,e.branch_id FROM employee_profiles e JOIN user_accounts u ON u.id=e.user_id
     WHERE u.id::text=$1 AND u.account_type='STAFF' AND u.is_active AND u.status='ACTIVE' AND u.deleted_at IS NULL
       AND e.status='ACTIVE' AND e.is_active AND e.deleted_at IS NULL AND (e.profile_type='TEACHER' OR EXISTS (
         SELECT 1 FROM user_role_assignments a JOIN roles r ON r.id=a.role_id WHERE a.user_id=u.id AND a.is_active AND r.is_active AND r.code='TEACHER'))
     FOR NO KEY UPDATE OF e FOR SHARE OF u`, [userId])).rows[0];
}

type Lesson = { sessionNumber: number; activityType: string; topicTitle: string };
export async function syllabus(courseId: string, pinnedId: string | null | undefined, db: DbClient = pool) {
  // An existing class keeps its version, including a class opened before a syllabus existed.
  if (pinnedId === null) return undefined;
  return (await db.query<{ id: string; sessions: Lesson[] }>(`SELECT id,sessions FROM course_syllabus_versions
    WHERE course_id=$1 AND (CASE WHEN $2::uuid IS NULL THEN status='ACTIVE' ELSE id=$2 END)
    ORDER BY updated_at DESC,id LIMIT 1`, [courseId, pinnedId ?? null])).rows[0];
}

export async function save(id: string | undefined, input: ClassInput, branchId: string, teacherId: string | null,
  syllabusId: string | null, db: DbClient = pool) {
  const params = [input.classCode,input.className,input.courseId,branchId,teacherId,syllabusId,input.studyMode.toUpperCase(),
    input.startDate,input.endDate ?? null,input.studyDays,input.startTime,input.endTime,input.roomLabel || null,
    input.maxStudents,input.status.toUpperCase(),input.isPublishedOnWeb];
  const sql = id ? `UPDATE classes SET class_code=$1,class_name=$2,course_id=$3,branch_id=$4,teacher_id=$5,
    syllabus_version_id=$6,study_mode=$7,start_date=$8,end_date=$9,study_days=$10,start_time=$11,end_time=$12,
    room_label=$13,max_students=$14,status=$15,is_published_on_web=$16 WHERE id=$17`
    : `INSERT INTO classes (class_code,class_name,course_id,branch_id,teacher_id,syllabus_version_id,study_mode,
      start_date,end_date,study_days,start_time,end_time,room_label,max_students,status,is_published_on_web)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`;
  if (id) params.push(id);
  return (await db.query<{ id: string }>(sql + ' RETURNING id', params)).rows[0]!.id;
}

// A referenced lesson carries student or teacher history. Class edits may change only the remaining timetable.
const editableLesson = `s.status IN ('SCHEDULED','CANCELLED') AND s.session_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
  AND NOT EXISTS (SELECT 1 FROM teaching_session_plans WHERE session_id=s.id)
  AND NOT EXISTS (SELECT 1 FROM attendance_records WHERE session_id=s.id)
  AND NOT EXISTS (SELECT 1 FROM attendance_audit_logs WHERE session_id=s.id)
  AND NOT EXISTS (SELECT 1 FROM class_assignments WHERE session_id=s.id)`;

export type ScheduledLesson = { number: number; week: number; date: string; activity: string; title: string };

export async function syncSessions(id: string, lessons: ScheduledLesson[], teacher: string | null, input: ClassInput, db: DbClient = pool) {
  await db.query(`UPDATE schedule_sessions s SET status='CANCELLED' WHERE s.class_id=$1 AND s.session_number>$2
    AND s.status='SCHEDULED' AND ${editableLesson}`, [id, lessons.length]);
  if (!lessons.length) return;
  await db.query(`INSERT INTO schedule_sessions AS s
    (class_id,teacher_id,session_number,week_index,session_date,start_time,end_time,room_label,activity_type,official_title)
    SELECT $1,$2,l.number,l.week,l.date,$3,$4,$5,l.activity,l.title FROM jsonb_to_recordset($6)
      AS l(number int,week int,date date,activity text,title text)
    ON CONFLICT (class_id,session_number) DO UPDATE SET teacher_id=excluded.teacher_id,week_index=excluded.week_index,
      session_date=excluded.session_date,start_time=excluded.start_time,end_time=excluded.end_time,room_label=excluded.room_label,
      activity_type=excluded.activity_type,official_title=excluded.official_title,status='SCHEDULED'
    WHERE ${editableLesson}`, [id, teacher, input.startTime, input.endTime, input.roomLabel || null, JSON.stringify(lessons)]);
}

export async function conflictsWithSession(id: string, teacher: string, db: DbClient = pool) {
  return (await db.query(`SELECT 1 FROM schedule_sessions s JOIN schedule_sessions other
    ON other.teacher_id=s.teacher_id AND other.session_date=s.session_date AND other.class_id<>s.class_id
    AND other.start_time<s.end_time AND s.start_time<other.end_time JOIN classes c ON c.id=other.class_id
    WHERE s.class_id=$1 AND s.teacher_id=$2 AND s.status<>'CANCELLED' AND other.status<>'CANCELLED'
    AND c.is_active AND c.deleted_at IS NULL AND c.status NOT IN ('COMPLETED','CANCELLED') LIMIT 1`, [id, teacher])).rowCount === 1;
}

export async function hasSessionsOutsideDates(id: string, input: ClassInput, db: DbClient = pool) {
  return (await db.query(`SELECT 1 FROM schedule_sessions WHERE class_id=$1 AND status<>'CANCELLED'
    AND (session_date<$2::date OR session_date>$3::date) LIMIT 1`, [id, input.startDate, input.endDate ?? null])).rowCount === 1;
}

export async function unscheduledTeacherClasses(id: string, teacher: string, input: ClassInput, db: DbClient = pool) {
  return (await db.query<{ study_days: string; start_date: string; end_date: string | null }>(
    `SELECT study_days,to_char(start_date,'YYYY-MM-DD') AS start_date,to_char(end_date,'YYYY-MM-DD') AS end_date
     FROM classes c WHERE teacher_id=$1 AND id<>$2 AND is_active AND deleted_at IS NULL AND status NOT IN ('CANCELLED','COMPLETED')
     AND start_time<$4 AND $3<end_time AND NOT EXISTS (SELECT 1 FROM schedule_sessions s WHERE s.class_id=c.id)`,
    [teacher, id, input.startTime, input.endTime])).rows;
}
