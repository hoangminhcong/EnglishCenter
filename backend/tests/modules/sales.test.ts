import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { before, after } from 'node:test';
import { app } from '../../src/app.ts';
import { pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';

const schema = 'sales_test_' + randomUUID().replaceAll('-', '');
const dbEnabled = Boolean(process.env.TEST_DATABASE_URL);
let server: Server;
let base: string;
before(async () => {
  if (dbEnabled) {
    process.env.PGOPTIONS = '-c search_path=' + schema;
    await pool.query('CREATE SCHEMA ' + schema);
    assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema);
    await runMigrations();
  }
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = 'http://127.0.0.1:' + address.port + '/api/v1';
});
after(async () => {
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  try { if (dbEnabled) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await pool.end(); }
});
async function api(path: string, method = 'GET', body?: object, token?: string) {
  const response = await fetch(base + path, {
    method, headers: {
      'Content-Type': 'application/json', Origin: 'http://localhost:5174',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = await response.json();
  return { status: response.status, data: json.data, error: json.error };
}
const root = '/staff/sales';
test('sales operations require authenticated staff', async () => {
  for (const [url, method] of [['dashboard', 'GET'], ['leads', 'GET'], ['leads', 'POST'], ['leads/duplicates', 'GET'], ['leads/id', 'GET'],
  ['leads/id', 'PATCH'], ['leads/id/status', 'POST'], ['leads/id/course-interest', 'POST'], ['consultations', 'POST'],
  ['follow-ups', 'POST'], ['follow-ups/id/status', 'PATCH'], ['registrations', 'GET'], ['registrations', 'POST'],
  ['registrations/id', 'GET'], ['registrations/id', 'PUT'], ['registrations/id/status', 'POST']])
    assert.equal((await api(root + '/' + url, method)).status, 401);
});

test('CRM transactions, scoped access, registration snapshots and review', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const a = randomUUID(), b = randomUUID(), reviewer = randomUUID(), branch = randomUUID(), otherBranch = randomUUID();
  const course = randomUUID(), otherCourse = randomUUID(), cls = randomUUID(), otherCls = randomUUID(), policy = randomUUID();
  const password = 'SalesLocal#123';
  const hash = await hashPassword(password);
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'hn','Hà Nội','HN','','','',''),($2,'hue','Huế','HUE','','','','')`, [branch, otherBranch]);
  await pool.query("INSERT INTO roles(code,name,portal_type) SELECT x,x,'STAFF' FROM unnest(ARRAY['SALES','ACADEMIC']) x");
  await seedRolePermissions(pool);
  const tokens: string[] = [];
  for (const [id, name, role, loc, department] of [[a, 'sale_a', 'SALES', branch, 'dept-sales'], [b, 'sale_b', 'SALES', otherBranch, 'dept-board'],
  [reviewer, 'reviewer', 'ACADEMIC', branch, 'dept-academic']]) {
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,$2,$3,$4,'STAFF')", [id, name, name + '@example.test', hash]);
    await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0900000000',$3,'EMPLOYEE',$4,id FROM departments WHERE code=$5`, [id, name, name + '@example.test', loc, department]);
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type) SELECT $1,id,$3 FROM roles WHERE code=$2`,
      [id, role, role === 'SALES' ? 'OWN' : 'ALL']);
    const login = await api('/auth/login', 'POST', { identifier: name, password });
    assert.equal(login.status, 200, JSON.stringify(login.error));
    tokens.push(login.data.accessToken);
  }
  const crm = (url: string, method = 'GET', body?: object, user = 0) => api(root + url, method, body, tokens[user]);
  for (const [cid, code, classId] of [[course, 'LR', cls], [otherCourse, 'ADV', otherCls]]) {
    await pool.query(`INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status,listed_tuition_vnd) VALUES($1,$2,$2,$2,'600+','ACTIVE',8000000)`, [cid, code]);
    await pool.query(`INSERT INTO classes(id,class_code,class_name,course_id,branch_id,start_date,end_date,study_days,start_time,end_time,
      registration_deadline,max_students,status,is_published_on_web) VALUES($1,$2,$2,$3,$4,'2081-01-01','2081-04-01','Thứ 2 - Thứ 4',
      '18:00','20:00','2081-01-15',1,'OPEN',true)`, [classId, code, cid, branch]);
  }
  await pool.query(`INSERT INTO tuition_policies(id,policy_code,course_id,listed_tuition_vnd,net_tuition_vnd,effective_from,status,discount_program_name,
    discount_amount_vnd) VALUES($1,'JAN',$2,7000000,6400000,'2020-01-01','ACTIVE','Ưu đãi',600000)`, [policy, course]);
  await pool.query("INSERT INTO score_scale_versions(version_code,title,status) VALUES('scale-1','Scale 1','ACTIVE')");
  const form = {
    fullName: 'Nguyễn An', phone: '+84 901 234 567', email: 'AN@example.test', learningNeed: 'TOEIC', interestedCourseIds: [course], source: 'manual',
    consentSummary: 'Đồng ý liên hệ', assignedSaleId: a, preferredBranchId: 'hn'
  };
  const ownClass = await api('/staff/training/center-classes', 'GET', undefined, tokens[0]);
  assert.ok(ownClass.data.some((c: { id: string }) => c.id === cls));
  const [first, second] = await Promise.all([crm('/leads', 'POST', form), crm('/leads', 'POST', { ...form, phone: '0901234567' })]);
  assert.deepEqual([first.status, second.status].sort(), [201, 409]);
  const lead = (first.data ?? second.data).id;
  const lp = '/leads/' + lead;
  await t.test('lead owners, normalized duplicates, masked warnings and permission scopes', async () => {
    assert.equal((await crm(lp)).data.lead.phone, '0901234567');
    assert.equal((await crm(lp, 'GET', undefined, 1)).status, 403);
    assert.equal((await crm('/leads', 'POST', { ...form, assignedSaleId: b })).status, 403);
    const warning = (await crm('/leads/duplicates?email=an%40example.test', 'GET', undefined, 1)).data[0];
    assert.equal(warning.isAccessibleByCurrentActor, false);
    assert.notEqual(warning.fullName, form.fullName);
    assert.equal(warning.matchedBy, 'email');
    assert.deepEqual((await crm('/leads/duplicates?phone=84901234567&excludeLeadId=' + lead)).data, []);
    assert.equal((await crm('/leads', 'GET', undefined, 2)).status, 403);
    assert.equal((await crm(lp + '/status', 'POST', { leadId: randomUUID(), toStatus: 'Contacting' })).status, 400);
    assert.equal((await crm(lp + '/status', 'POST', { leadId: lead, toStatus: 'Registered' })).status, 400);
    assert.equal((await crm(lp + '/status', 'POST', { leadId: lead, toStatus: 'Lost' })).status, 200);
    assert.equal((await crm(lp + '/status', 'POST', { leadId: lead, toStatus: 'Contacting' })).status, 400);
    assert.equal((await crm(lp + '/status', 'POST', { leadId: lead, toStatus: 'Contacting', reason: 'Khách muốn tư vấn lại' })).status, 200);
    await pool.query("UPDATE user_role_assignments SET scope_type='TEAM' WHERE user_id=$1", [b]);
    assert.equal((await crm(lp, 'GET', undefined, 1)).status, 403);
    await pool.query("UPDATE user_role_assignments SET scope_type='BRANCH',scope_ids=ARRAY[$2::uuid] WHERE user_id=$1", [b, branch]);
    assert.equal((await crm(lp, 'GET', undefined, 1)).status, 200);
    await pool.query("UPDATE user_role_assignments SET scope_type='OWN',scope_ids='{}' WHERE user_id=$1", [b]);
  });
  await t.test('consultations, interest, follow-up and dashboard share scoped lead history', async () => {
    const cons = await crm('/consultations', 'POST', {
      leadId: lead, channel: 'message', summary: 'Tư vấn lịch', identifiedNeed: 'Đi làm', advisedCourseId: course,
      advisedClassId: cls, outcome: 'Hẹn lại', saleId: b
    });
    assert.equal(cons.status, 201, JSON.stringify(cons.error));
    assert.equal(cons.data.saleId, a);
    assert.equal((await crm(lp + '/course-interest', 'POST', { leadId: lead, courseId: otherCourse, classId: cls, identifiedNeed: 'Ôn thi', targetGoalNote: '600', proposalReason: 'Học tối' })).status, 400);
    assert.equal((await crm(lp + '/course-interest', 'POST', { leadId: lead, courseId: course, classId: cls, identifiedNeed: 'Ôn thi', targetGoalNote: '600', proposalReason: 'Học tối' })).status, 200);
    const follow = await crm('/follow-ups', 'POST', { leadId: lead, dueAt: '2020-04-01T09:00:00+07:00', note: 'Gọi lại' });
    assert.equal(follow.status, 201, JSON.stringify(follow.error));
    let dashboard = await crm('/dashboard?period=today');
    assert.equal(dashboard.status, 200, JSON.stringify(dashboard.error));
    assert.equal(dashboard.data.kpis.overdueFollowUpsCount, 1);
    assert.equal(dashboard.data.leads[0].nextFollowUp.id, follow.data.id);
    assert.ok(dashboard.data.recentActivities.every((e: { actorName: string }) => e.actorName === 'sale_a'));
    const url = '/follow-ups/' + follow.data.id + '/status';
    assert.equal((await crm(url, 'PATCH', { status: 'Completed' }, 1)).status, 403);
    assert.equal((await crm(url, 'PATCH', { status: 'Completed' })).status, 200);
    assert.equal((await crm(url, 'PATCH', { status: 'Missed' })).status, 409);
    assert.equal((await crm(lp)).data.consultations.length, 2);
    dashboard = await crm('/dashboard?period=7d', 'GET', undefined, 1);
    assert.deepEqual(dashboard.data.leads, []);
    assert.deepEqual(dashboard.data.recentActivities, []);
  });
  const regForm = {
    mode: 'submit', leadId: lead, courseId: course, classId: cls, branchId: 'hn', scoreGoal: {
      skillCategory: 'listening_reading', currentScore: 0, targetScore: 650,
      scaleVersionCode: 'forged'
    }, commitment: { advisedOutcomeLabel: 'forged', attendanceAndHomeworkConditions: 'Học đủ buổi', consultationNote: '', customerConfirmedInfo: true },
    estimatedTuition: { policyId: policy, hasPricingData: true, listedTuitionVnd: 1, discountAmountVnd: 1, netEstimatedTuitionVnd: 0 }
  };
  const create = (body: object) => crm('/registrations', 'POST', body);
  const draft = await create({ ...regForm, mode: 'draft' });
  assert.equal(draft.status, 201, JSON.stringify(draft.error));
  const reg = draft.data.id, rp = '/registrations/' + reg;
  const transition = (toStatus: string, note?: string, user = 0) => crm(rp + '/status', 'POST', { registrationId: reg, toStatus, note }, user);
  await t.test('submission checks re-run under lock and roll back before history or lead status changes', async () => {
    assert.equal((await crm(rp, 'GET', undefined, 1)).status, 403);
    assert.equal((await crm(rp, 'PUT', { ...regForm, branchId: 'hue' })).status, 400);
    assert.equal((await crm(rp, 'PUT', { ...regForm, commitment: { ...regForm.commitment, customerConfirmedInfo: false } })).status, 400);
    await pool.query("UPDATE classes SET registration_deadline='2020-01-01' WHERE id=$1", [cls]);
    assert.equal((await transition('Submitted')).status, 409);
    await pool.query('UPDATE classes SET registration_deadline=NULL WHERE id=$1', [cls]);
    const student = randomUUID();
    await pool.query("INSERT INTO student_profiles(id,student_code,full_name,phone,branch_id) VALUES($1,'ST','Học viên','0900000001',$2)", [student, branch]);
    await pool.query(`INSERT INTO enrollments(enrollment_code,student_id,course_id,class_id,branch_id,status) VALUES('E1',$1,$2,$3,$4,'HOLD')`, [student, course, cls, branch]);
    assert.equal((await transition('Submitted')).status, 409);
    await pool.query("UPDATE enrollments SET status='TRANSFERRED' WHERE student_id=$1", [student]);
    const competing = await create({ ...regForm, courseId: otherCourse, classId: otherCls, estimatedTuition: { ...regForm.estimatedTuition, policyId: undefined } });
    assert.equal(competing.status, 409, JSON.stringify(competing.error));
    assert.equal((await crm(rp)).data.statusHistory.length, 1);
    assert.equal((await crm(lp)).data.lead.status, 'Contacting');
    const submitted = await transition('Submitted');
    assert.equal(submitted.status, 200, JSON.stringify(submitted.error));
    assert.equal(submitted.data.scoreGoal.scaleVersionCode, 'scale-1');
    assert.equal(submitted.data.commitment.advisedOutcomeLabel, '600+');
    assert.equal(submitted.data.snapshot.netEstimatedTuitionVnd, 6400000);
    assert.equal(submitted.data.snapshot.listedTuitionVnd, 7000000);
    assert.equal(submitted.data.snapshot.classCode, 'LR');
    assert.equal(submitted.data.saleId, a);
    assert.equal((await crm(lp)).data.lead.status, 'Registered');
    assert.equal((await create(regForm)).status, 409);
  });
  await t.test('review uses its own grant, freezes prices and does not enroll students', async () => {
    assert.equal((await transition('Reviewing')).status, 403);
    assert.equal((await transition('Reviewing', undefined, 2)).status, 200);
    assert.equal((await transition('NeedAdditionalInfo', undefined, 2)).status, 400);
    assert.equal((await transition('NeedAdditionalInfo', 'Thiếu thông tin', 2)).status, 200);
    assert.equal((await transition('Submitted', undefined, 2)).status, 403);
    assert.equal((await crm(rp, 'PUT', { ...regForm, registrationId: reg })).status, 200);
    assert.equal((await transition('Reviewing', undefined, 2)).status, 200);
    await pool.query("UPDATE tuition_policies SET listed_tuition_vnd=9000000,net_tuition_vnd=8400000 WHERE id=$1", [policy]);
    assert.equal((await transition('Approved', 'Đã duyệt', 2)).status, 200);
    const detail = await crm(rp);
    assert.equal(detail.data.registration.snapshot.listedTuitionVnd, 7000000);
    assert.equal(detail.data.registration.reviewerNote, 'Đã duyệt');
    assert.equal(detail.data.statusHistory.length, 7);
    assert.equal(detail.data.relatedConsultations.length, 2);
    assert.equal((await transition('Converted', undefined, 2)).status, 409);
    assert.equal((await pool.query('SELECT id FROM enrollments WHERE source_registration_id=$1', [reg])).rowCount, 0);
    assert.equal((await crm('/dashboard?period=30d')).data.kpis.conversionRatePercent, 100);
  });
  await t.test('website inquiries reach the CRM and can be submitted for a published class', async () => {
    const publicPath = '/public/consultations';
    const publicForm = {
      source: 'schedule-modal', fullName: 'Khách từ web', phone: '0901111222', scheduleId: cls,
      branchName: 'Sai cơ sở', courseName: 'Sai khóa', note: 'Muốn học buổi tối', assignedSaleId: reviewer
    };
    const receipt = await api(publicPath, 'POST', publicForm);
    assert.equal(receipt.status, 201, JSON.stringify(receipt.error));
    assert.deepEqual(Object.keys(receipt.data), ['message']);
    assert.equal((await api(publicPath, 'POST', { ...publicForm, scheduleId: randomUUID() })).status, 404);
    assert.equal((await api(publicPath, 'POST', { ...publicForm, phone: 'invalid' })).status, 422);
    await pool.query("UPDATE user_role_assignments SET scope_type='ALL' WHERE user_id=$1", [a]);
    const inquiry = (await crm('/leads')).data.find((row: { phone: string }) => row.phone === publicForm.phone);
    assert.deepEqual(inquiry.interestedCourseIds, [course]);
    assert.equal(inquiry.preferredBranchId, 'hn');
    assert.equal(inquiry.interestedClassId, cls);
    assert.equal(inquiry.source, 'schedule-modal');
    assert.notEqual(inquiry.assignedSaleId, reviewer);
    assert.ok(inquiry.learningNeed.includes(publicForm.note));
    const edit = await crm('/leads/' + inquiry.id, 'PATCH', { ...inquiry, assignedSaleId: a, leadId: inquiry.id });
    assert.equal(edit.status, 200, JSON.stringify(edit.error));
    const contact = await crm('/consultations', 'POST', { leadId: inquiry.id, channel: 'phone', summary: 'Tư vấn từ website', identifiedNeed: 'Học tối', outcome: 'Muốn đăng ký' });
    assert.equal(contact.status, 201);
    const pair = await Promise.all([create({ ...regForm, leadId: inquiry.id }), create({ ...regForm, leadId: inquiry.id })]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
    assert.equal((await crm('/leads/' + inquiry.id)).data.registrations.length, 1);
    const footer = {
      source: 'footer-form', fullName: 'Footer', phone: '0901222333', courseName: 'ADV', facebook: 'fb.com/customer',
      school: 'Trường A', purpose: 'Thi tốt nghiệp', currentLevel: '300', targetGoal: '600', preferredTime: 'Sau 17h'
    };
    assert.equal((await api(publicPath, 'POST', footer)).status, 201);
    const footerLead = (await crm('/leads')).data.find((row: { phone: string }) => row.phone === footer.phone);
    assert.equal(footerLead.source, 'website-consultation');
    assert.equal(footerLead.learningNeed, footer.purpose);
    assert.equal(footerLead.facebookUrl, 'https://fb.com/customer');
    assert.equal(footerLead.schoolOrWork, footer.school);
    assert.deepEqual(footerLead.interestedCourseIds, [otherCourse]);
    assert.equal(footerLead.preferredContactTime, footer.preferredTime);
    assert.equal((await crm('/leads', 'POST', { ...form, assignedSaleId: b, allowDuplicateOverride: true })).status, 201);
  });
  await t.test('reassigning a lead transfers open appointments and respects the original registration owner', async () => {
    const reminder = await crm('/follow-ups', 'POST', { leadId: lead, dueAt: '2081-01-01T09:00:00+07:00', note: 'Gọi sau' });
    const moved = await crm(lp, 'PATCH', { ...form, leadId: lead, assignedSaleId: b, allowDuplicateOverride: true });
    assert.equal(moved.status, 200, JSON.stringify(moved.error));
    const transferred = (await crm(lp, 'GET', undefined, 1)).data;
    assert.equal(transferred.followUps.find((f: { id: string }) => f.id === reminder.data.id).assignedSaleId, b);
    assert.deepEqual(transferred.registrations, []);
    await pool.query("UPDATE user_role_assignments SET scope_type='OWN' WHERE user_id=$1", [a]);
    assert.equal((await crm(lp)).status, 403);
    const oldRegistration = await crm(rp);
    assert.equal(oldRegistration.data.lead, null);
    assert.deepEqual(oldRegistration.data.relatedConsultations, []);
  });
  await t.test('public intake throttles repeated requests', async () => {
    let response;
    for (let i = 0; i <= 10; i++) {
      response = await api('/public/consultations', 'POST', {});
      if (response.status === 429) break;
      assert.equal(response.status, 422);
    }
    assert.equal(response?.status, 429);
  });
});
