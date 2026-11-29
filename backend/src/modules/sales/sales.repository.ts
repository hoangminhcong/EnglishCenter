import { pool, type DbClient } from '../../config/db.ts';
import { scopedRecords, scopeParams, type SalesAccess, type SalesOwner } from '../../shared/types/sales-access.ts';
import type { Intake, LeadInput, Duplicates, Consultation, FollowUp, FollowStatus } from './sales.schema.ts';

type LeadRow = SalesOwner & { id: string; data: { id: string; fullName: string; phone: string; status: string; assignedSaleId: string; interestedClassId?: string } };
const consultationFields = `id,lead_id AS "leadId",consulted_at AS "consultedAt",sale_id AS "saleId",lower(channel) AS channel,
  summary,identified_need AS "identifiedNeed",advised_course_id AS "advisedCourseId",advised_class_id AS "advisedClassId",outcome,note`;
const followFields = `id,lead_id AS "leadId",assigned_sale_id AS "assignedSaleId",due_at AS "dueAt",note,
  crm_status(status) AS status,created_at AS "createdAt",completed_at AS "completedAt"`;
const activeSales = `FROM employee_profiles e JOIN user_accounts u ON u.id=e.user_id JOIN user_role_assignments a ON a.user_id=u.id
  JOIN roles r ON r.id=a.role_id WHERE r.code='SALES' AND r.is_active AND a.is_active AND e.status='ACTIVE' AND e.is_active
  AND e.deleted_at IS NULL AND u.status='ACTIVE' AND u.is_active AND u.deleted_at IS NULL`;

export async function lead(id: string, lock: boolean | 'share', db: DbClient = pool) {
  if (lock) await db.query('SELECT id FROM leads WHERE id::text=$1 FOR ' + (lock === 'share' ? 'SHARE' : 'UPDATE'), [id]);
  return (await db.query<LeadRow>('SELECT * FROM sales_lead_records WHERE id::text=$1', [id])).rows[0];
}
export async function listLeads(access: SalesAccess, db: DbClient = pool) {
  return (await db.query(`SELECT data FROM sales_lead_records WHERE ${scopedRecords} ORDER BY updated_at DESC,id`, scopeParams(access))).rows.map(r => r.data);
}
export async function seller(id: string, db: DbClient = pool) {
  return (await db.query<SalesOwner>(`SELECT u.id AS owner_id,e.department_id,e.branch_id ${activeSales} AND u.id=$1`, [id])).rows[0];
}
export async function catalogRefs(courses: string[], classId?: string, branchCode?: string, db: DbClient = pool) {
  return (await db.query(`SELECT (SELECT count(*)::int FROM course_catalogs WHERE id=ANY($1::uuid[]) AND is_active AND deleted_at IS NULL) AS found,
    (SELECT course_id FROM classes WHERE id=$2 AND is_active AND deleted_at IS NULL) AS class_course,
    (SELECT id FROM branches WHERE code=$3 AND is_active AND deleted_at IS NULL) AS branch`, [courses, classId || null, branchCode || null])).rows[0]!;
}
export async function lockContacts(phone: string, email: string | undefined, db: DbClient = pool) {
  for (const key of [phone, email].filter((s): s is string => !!s).sort()) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,7))', [key]);
  }
}
export async function duplicates(q: Duplicates, db: DbClient = pool) {
  return (await db.query<LeadRow & { matched_by: 'phone' | 'email' }>(`SELECT *,CASE WHEN crm_phone(phone)=$1 THEN 'phone' ELSE 'email' END AS matched_by
    FROM sales_lead_records WHERE (crm_phone(phone)=$1 OR lower(trim(email))=$2) AND id IS DISTINCT FROM $3::uuid ORDER BY updated_at DESC,id`,
    [q.phone || null, q.email || null, q.excludeLeadId])).rows;
}
export async function saveLead(id: string | undefined, input: LeadInput, branch: string | null, classId: string | null, db: DbClient = pool) {
  const args = [input.fullName, input.phone, input.email || null, input.facebookUrl || null, input.schoolOrWork || null, input.learningNeed,
  input.currentLevelNote || null, input.targetGoalNote || null, input.preferredContactTime || null, input.interestedCourseIds, branch, classId, input.assignedSaleId];
  const sql = id ? `UPDATE leads SET full_name=$1,phone=$2,email=$3,facebook_url=$4,school_or_work=$5,learning_need=$6,
    current_level_note=$7,target_goal_note=$8,preferred_contact_time=$9,interested_course_ids=$10,preferred_branch_id=$11,
    interested_class_id=$12,assigned_sale_id=$13 WHERE id=$14` :
    `INSERT INTO leads(full_name,phone,email,facebook_url,school_or_work,learning_need,current_level_note,target_goal_note,preferred_contact_time,
    interested_course_ids,preferred_branch_id,interested_class_id,assigned_sale_id,source,consent_summary)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`;
  const extra = 'source' in input ? [input.source.replaceAll('-', '_').toUpperCase(), input.consentSummary] : [id];
  return (await db.query<{ id: string }>(sql + ' RETURNING id', [...args, ...extra])).rows[0]!.id;
}
export async function assignFollowUps(leadId: string, owner: string, db: DbClient = pool) {
  await db.query("UPDATE follow_ups SET assigned_sale_id=$2 WHERE lead_id=$1 AND status='SCHEDULED'", [leadId, owner]);
}
export async function changeLeadState(id: string, from: string | null, to: string, actor: string, reason: string | undefined, db: DbClient = pool) {
  await db.query('UPDATE leads SET status=$2 WHERE id=$1', [id, to]);
  await db.query(`INSERT INTO lead_status_history(lead_id,from_status,to_status,changed_by_user_id,reason) VALUES($1,$2,$3,$4,$5)`,
    [id, from, to, actor, reason]);
}
export async function consultations(id: string, db: DbClient = pool) {
  return (await db.query(`SELECT jsonb_strip_nulls(to_jsonb(c)) AS data FROM (SELECT ${consultationFields} FROM consultations
    WHERE lead_id=$1 ORDER BY consulted_at DESC,id) c`, [id])).rows.map(r => r.data);
}
export async function detailLists(id: string, access: SalesAccess, db: DbClient = pool) {
  const follow = await db.query(`SELECT jsonb_strip_nulls(to_jsonb(f)) AS data FROM (SELECT ${followFields} FROM follow_ups WHERE lead_id=$1 ORDER BY due_at,id) f`, [id]);
  const history = await db.query(`SELECT h.id,h.lead_id AS "leadId",crm_status(h.from_status) AS "fromStatus",crm_status(h.to_status) AS "toStatus",
    h.changed_by_user_id AS "changedByUserId",e.full_name AS "changedByName",h.changed_at AS "changedAt",h.reason FROM lead_status_history h
    JOIN employee_profiles e ON e.user_id=h.changed_by_user_id WHERE lead_id=$1 ORDER BY h.changed_at DESC,h.id`, [id]);
  const regs = await db.query(`SELECT data FROM sales_registration_records WHERE ${scopedRecords} AND lead_id=$5 ORDER BY updated_at DESC,id`, [...scopeParams(access), id]);
  return { followUps: follow.rows.map(r => r.data), statusHistory: history.rows.map(h => ({ ...h, reason: h.reason ?? undefined })),
    registrations: regs.rows.map(r => r.data), consultations: await consultations(id, db) };
}
export async function addConsultation(c: Consultation, actor: string, target: string | undefined, db: DbClient = pool) {
  const result = await db.query(`WITH added AS (INSERT INTO consultations(lead_id,sale_id,channel,summary,identified_need,advised_course_id,advised_class_id,outcome,note)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${consultationFields}) SELECT jsonb_strip_nulls(to_jsonb(added)) AS data FROM added`,
    [c.leadId, actor, c.channel.toUpperCase(), c.summary, c.identifiedNeed, c.advisedCourseId, c.advisedClassId, c.outcome, c.note]);
  await db.query(`UPDATE leads SET interested_class_id=coalesce($2,interested_class_id),
    interested_course_ids=CASE WHEN $3::uuid IS NULL OR $3=ANY(interested_course_ids) THEN interested_course_ids ELSE array_append(interested_course_ids,$3) END,
    learning_need=coalesce($4,learning_need),target_goal_note=coalesce(nullif($5,''),target_goal_note) WHERE id=$1`,
    [c.leadId, c.advisedClassId, c.advisedCourseId, target === undefined ? null : c.identifiedNeed, target]);
  return result.rows[0]!.data;
}
export async function addFollowUp(f: FollowUp, owner: string, db: DbClient = pool) {
  await db.query('UPDATE leads SET updated_at=now() WHERE id=$1', [f.leadId]);
  const { rows } = await db.query(`INSERT INTO follow_ups(lead_id,assigned_sale_id,due_at,note) VALUES($1,$2,$3,$4) RETURNING ${followFields}`,
    [f.leadId, owner, f.dueAt, f.note]);
  return { ...rows[0], completedAt: undefined };
}
export async function followLead(id: string, db: DbClient = pool) {
  return (await db.query<{ lead_id: string }>('SELECT lead_id FROM follow_ups WHERE id::text=$1', [id])).rows[0]?.lead_id;
}
export async function finishFollow(id: string, status: FollowStatus, db: DbClient = pool) {
  const { rows: [row] } = await db.query(`UPDATE follow_ups SET status=upper($2),completed_at=CASE WHEN $2='Completed' THEN now() END
    WHERE id=$1 AND status='SCHEDULED' RETURNING ${followFields}`, [id, status]);
  return row && { ...row, completedAt: row.completedAt ?? undefined };
}
export async function publicRefs(input: Intake, db: DbClient = pool) {
  if (input.scheduleId) return (await db.query(`SELECT c.id AS class_id,c.course_id,b.id AS branch_id,k.name AS course_name,b.name AS branch_name
    FROM classes c JOIN branches b ON b.id=c.branch_id JOIN course_catalogs k ON k.id=c.course_id
    WHERE c.id=$1 AND c.is_published_on_web AND c.is_active AND c.deleted_at IS NULL AND c.status IN ('OPEN','UPCOMING','FULL')
    AND b.is_active AND b.deleted_at IS NULL AND b.show_in_schedule AND k.is_active AND k.deleted_at IS NULL AND k.status IN ('ACTIVE','PAUSED')`, [input.scheduleId])).rows[0];
  return (await db.query(`SELECT (SELECT id FROM course_catalogs WHERE lower($1) IN (lower(name),lower(slug),
    lower(trim(concat_ws(' ',coalesce(nullif(schedule_title,''),name),schedule_subtitle)))) AND is_active AND deleted_at IS NULL
    AND status IN ('ACTIVE','PAUSED') ORDER BY display_order,id LIMIT 1) AS course_id,
    (SELECT id FROM branches WHERE lower(name)=lower($2) AND is_active AND deleted_at IS NULL ORDER BY display_order,id LIMIT 1) AS branch_id`,
    [input.courseName, input.branchName])).rows[0];
}
export async function saveIntake(input: Intake, refs: { course_id?: string; branch_id?: string; class_id?: string; course_name?: string; branch_name?: string },
  db: DbClient = pool) {
  const need = [input.purpose, (!input.purpose || !refs.course_id) && (refs.course_name || input.courseName), input.note].filter(Boolean).join('\n');
  return (await db.query<{ id: string }>(`INSERT INTO leads(full_name,phone,email,facebook_url,school_or_work,learning_need,current_level_note,target_goal_note,
    preferred_contact_time,interested_course_ids,preferred_branch_id,interested_class_id,source,intake_details)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [input.fullName, input.phone, input.email || null, input.facebook || null,
  input.school || null, need, input.currentLevel, input.targetGoal,
  input.preferredTime, refs.course_id ? [refs.course_id] : [], refs.branch_id, refs.class_id,
  input.source === 'footer-form' ? 'WEBSITE_CONSULTATION' : input.source.replace('-', '_').toUpperCase(),
  { ...input, courseName: refs.course_name ?? input.courseName, branchName: refs.branch_name ?? input.branchName }])).rows[0]!.id;
}

export async function dashboard(period: 'today' | '7d' | '30d', access: SalesAccess, db: DbClient = pool) {
  const days = { today: 1, '7d': 7, '30d': 30 }[period];
  const result = await db.query(`WITH l AS (SELECT * FROM sales_lead_records WHERE ${scopedRecords}),
    r AS (SELECT * FROM sales_registration_records WHERE ${scopedRecords}),
    cons AS (SELECT c.* FROM consultations c JOIN l ON l.id=c.lead_id),
    f AS (SELECT f.*,l.data->>'fullName' AS name,l.phone FROM follow_ups f JOIN l ON l.id=f.lead_id
      WHERE $6::boolean OR f.assigned_sale_id=$2),
    follow AS (SELECT f.lead_id,f.due_at,f.status,jsonb_strip_nulls(jsonb_build_object('id',f.id,'leadId',f.lead_id,
      'dueAt',f.due_at,'note',f.note,'assignedSaleId',f.assigned_sale_id,'status',crm_status(f.status),
      'createdAt',f.created_at,'completedAt',f.completed_at)) AS data,f.name,f.phone FROM f),
    activities AS (
      SELECT id,lead_id,consulted_at AS occurred,'consultation' AS kind,sale_id AS actor,summary AS description FROM cons
      UNION ALL SELECT h.id,h.lead_id,h.changed_at,'status_change',h.changed_by_user_id,'Trạng thái khách hàng: '||crm_status(h.to_status)
        FROM lead_status_history h JOIN l ON l.id=h.lead_id
      UNION ALL SELECT id,lead_id,updated_at,'followup',assigned_sale_id,note FROM f
      UNION ALL SELECT h.id,r.lead_id,h.changed_at,'registration',h.changed_by_user_id,'Hồ sơ '||(r.data->>'registrationCode')||': '||crm_status(h.to_status)
        FROM registration_status_history h JOIN r ON r.id=h.registration_id JOIN l ON l.id=r.lead_id),
    bounds AS (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS today),
    limits AS (SELECT (today-($5::int-1))::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS first,
      (today+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS tomorrow FROM bounds)
    SELECT jsonb_build_object(
      'newLeadsInPeriod',(SELECT count(*) FROM l WHERE (data->>'createdAt')::timestamptz>=first),
      'untouchedNewLeadsCount',(SELECT count(*) FROM l WHERE data->>'status'='New'),
      'activeConsultingCount',(SELECT count(*) FROM l WHERE data->>'status' IN ('Contacting','Consulting','FollowUp','Interested')),
      'followUpsDueOrOverdueToday',(SELECT count(*) FROM f WHERE status='SCHEDULED' AND due_at<tomorrow),
      'overdueFollowUpsCount',(SELECT count(*) FROM f WHERE status='SCHEDULED' AND due_at<now()),
      'upcomingFollowUpsCount',(SELECT count(*) FROM f WHERE status='SCHEDULED' AND due_at>=tomorrow),
      'registeredLeadsCount',(SELECT count(*) FROM l WHERE data->>'status'='Registered'),
      'approvedOrConvertedInPeriod',(SELECT count(*) FROM r WHERE data->>'status' IN ('Approved','Converted') AND updated_at>=first),
      'convertedRegistrationsCount',(SELECT count(*) FROM r WHERE data->>'status'='Converted'),
      'pendingReviewRegistrationsCount',(SELECT count(*) FROM r WHERE data->>'status' IN ('Submitted','Reviewing','NeedAdditionalInfo')),
      'conversionRatePercent',(SELECT coalesce(round(100.0*count(*) FILTER (WHERE data->>'status'='Registered'
        OR EXISTS (SELECT 1 FROM r WHERE r.lead_id=l.id AND r.data->>'status' IN ('Approved','Converted')))/nullif(count(*),0),1),0) FROM l)) AS kpis,
      coalesce((SELECT jsonb_agg(l.data||jsonb_strip_nulls(jsonb_build_object('lastContactedAt',
        (SELECT max(consulted_at) FROM cons WHERE cons.lead_id=l.id),'nextFollowUp',
        (SELECT data FROM follow WHERE lead_id=l.id AND status='SCHEDULED' ORDER BY due_at,data->>'id' LIMIT 1))) ORDER BY l.updated_at DESC,l.id)
        FROM l),'[]') AS leads,
      coalesce((SELECT jsonb_agg(data||jsonb_build_object('leadName',name,'leadPhone',phone) ORDER BY due_at,data->>'id') FROM follow),'[]') AS "followUps",
      coalesce((SELECT jsonb_agg(to_jsonb(events) ORDER BY events."occurredAt" DESC,events.id) FROM
        (SELECT a.id,a.occurred AS "occurredAt",a.kind,a.lead_id AS "leadId",l.data->>'fullName' AS "leadName",
         e.full_name AS "actorName",a.description FROM activities a JOIN l ON l.id=a.lead_id
         JOIN employee_profiles e ON e.user_id=a.actor ORDER BY a.occurred DESC,a.id LIMIT 8) events),'[]') AS "recentActivities"
    FROM limits`, [...scopeParams(access), days, access.scopes.some(s => s.type !== 'OWN')]);
  return result.rows[0];
}
