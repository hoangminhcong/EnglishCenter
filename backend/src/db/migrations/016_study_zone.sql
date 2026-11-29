-- Study Zone authoring, stable question identifiers and graded attempt snapshots.
INSERT INTO study_zone_categories(slug,title,description,display_order) VALUES
  ('grammar','Ngữ pháp TOEIC (Grammar)','Hệ thống chủ điểm ngữ pháp và bài tập trắc nghiệm Part 5 – Part 6.',1),
  ('vocabulary','Từ vựng TOEIC (Vocabulary)','Từ vựng theo chủ đề thương mại, văn phòng, nhân sự và hợp đồng.',2),
  ('listening','Luyện nghe TOEIC (Listening)','Luyện phản xạ nghe tranh tả người/vật, hỏi đáp ngắn và hội thoại.',3)
ON CONFLICT(slug) DO NOTHING;

ALTER TABLE study_zone_topics ADD COLUMN created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT;
ALTER TABLE study_zone_exercises ADD COLUMN code VARCHAR(64), ADD COLUMN slug VARCHAR(200);
ALTER TABLE study_zone_exercises DROP CONSTRAINT study_zone_exercises_status_check,
  ADD CONSTRAINT study_zone_exercises_status_check CHECK (status IN ('DRAFT','PUBLISHED','HIDDEN','ARCHIVED'));
CREATE UNIQUE INDEX uq_study_exercise_code ON study_zone_exercises (upper(coalesce(code,id::text)));
CREATE UNIQUE INDEX uq_study_exercise_slug ON study_zone_exercises (lower(coalesce(slug,id::text)));

ALTER TABLE study_zone_questions ADD COLUMN client_id TEXT,
  ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;
CREATE UNIQUE INDEX uq_study_question_ref ON study_zone_questions (exercise_id,(coalesce(client_id,id::text)));
ALTER TABLE study_zone_answer_keys ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE study_zone_attempts ADD COLUMN reviews JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE VIEW study_topic_records AS
SELECT t.id,t.category_id,t.created_by_user_id AS owner_id,p.department_id,p.branch_id,t.order_number,
  t.slug,t.title,c.slug AS category,t.status='PUBLISHED' AS is_published,c.status='ACTIVE' AS category_active,
  jsonb_build_object('id',t.id,'slug',t.slug,'category',c.slug,'title',t.title,'shortDescription',t.short_description,
    'level',t.level_label,'orderNumber',t.order_number,'isPublished',t.status='PUBLISHED') AS data,
  jsonb_strip_nulls(jsonb_build_object('thumbnail',t.thumbnail_url,'lessonsCount',t.lessons_count,'wordsCount',t.words_count,
    'durationLabel',t.duration_label,'listeningType',t.listening_type)) AS public_fields
FROM study_zone_topics t JOIN study_zone_categories c ON c.id=t.category_id
LEFT JOIN employee_profiles p ON p.user_id=t.created_by_user_id WHERE t.is_active;

CREATE VIEW study_exercise_records AS
SELECT e.id,e.topic_id,e.sub_topic_id,t.owner_id,t.department_id,t.branch_id,e.display_order,e.status,e.updated_at,
  (t.category_active AND t.is_published AND e.status='PUBLISHED') AS visible,
  jsonb_build_object('id',e.id,'topicSlug',t.slug,'category',t.category,'title',e.title,'subtitle',e.subtitle,
    'description',e.description,'level',e.level_label,'instructions',e.instructions) AS data,
  e.duration_minutes,coalesce(e.code,upper(e.id::text)) AS code,coalesce(e.slug,e.id::text) AS slug,t.title AS topic_title
FROM study_zone_exercises e JOIN study_topic_records t ON t.id=e.topic_id WHERE e.is_active;

CREATE VIEW study_public_summaries AS
SELECT e.id,e.topic_id,e.sub_topic_id,e.display_order,jsonb_strip_nulls(jsonb_build_object(
  'id',e.id,'title',e.data->>'title','subtitle',e.data->>'subtitle','level',e.data->>'level',
  'durationMinutes',e.duration_minutes,'questionCount',(SELECT count(*) FROM study_zone_questions q
    WHERE q.exercise_id=e.id AND q.is_active))) AS data
FROM study_exercise_records e WHERE e.visible;
