-- Drafts may be incomplete. Published content uses the version-scoped relational tables.
ALTER TABLE test_definitions ADD COLUMN created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  ADD COLUMN authoring_draft JSONB;
ALTER TABLE test_versions ADD COLUMN metadata_snapshot JSONB, ADD COLUMN publisher_label TEXT;
ALTER TABLE question_groups ADD COLUMN authoring_id TEXT;
ALTER TABLE questions ADD COLUMN authoring_id TEXT;
ALTER TABLE question_options ADD COLUMN authoring_id TEXT;

CREATE VIEW test_authoring_definitions AS
SELECT d.id,d.created_by_user_id AS owner_id,p.department_id,p.branch_id,d.updated_at,d.active_version_number,
  d.status,d.authoring_draft,greatest(d.attempts_count,(SELECT count(*)::int FROM test_attempts a WHERE a.test_id=d.id)) AS attempts_count,
  jsonb_build_object('code',d.code,'slug',d.slug,'title',d.title,'collectionGroup',d.collection_group,
    'skillCategory',lower(d.skill_category),'difficulty',d.difficulty_label,'testType',CASE d.test_type
    WHEN 'FULL_TEST' THEN 'Full Test 7 Parts' WHEN 'MINI_TEST' THEN 'Mini Test' WHEN 'PART_PRACTICE' THEN 'Luyện chuyên sâu' END,
    'durationMinutes',d.duration_minutes,'standardTotalQuestions',d.standard_total_questions,
    'allowPartSelection',d.allow_part_selection,'availableDurationOptions',d.available_duration_options,
    'thumbnail',d.thumbnail_url,'description',d.description,'generalInstructions',d.general_instructions,
    'scoreScaleVersionCode',coalesce(s.version_code,'')) AS metadata
FROM test_definitions d LEFT JOIN employee_profiles p ON p.user_id=d.created_by_user_id
LEFT JOIN score_scale_versions s ON s.id=d.score_scale_version_id
WHERE d.is_active AND d.deleted_at IS NULL AND d.test_type IN ('FULL_TEST','MINI_TEST','PART_PRACTICE');

-- Capture available catalog metadata before any editor changes a pre-existing definition.
UPDATE test_versions v SET metadata_snapshot=d.metadata || jsonb_build_object('scoreScaleVersionCode',coalesce(
  (SELECT version_code FROM score_scale_versions WHERE id=v.score_scale_version_id),d.metadata->>'scoreScaleVersionCode'))
FROM test_authoring_definitions d WHERE d.id=v.test_id;

CREATE VIEW test_authoring_questions AS
SELECT q.test_version_id,q.question_group_id,q.display_order,q.question_number,q.id,
  coalesce(q.authoring_id,q.id::text) AS ref,
  jsonb_strip_nulls(jsonb_build_object('id',coalesce(q.authoring_id,q.id::text),'questionNumber',q.question_number,
    'partNumber',q.part_number,'groupId',coalesce(g.authoring_id,g.id::text),'questionText',coalesce(q.question_text,''),
    'audioUrl',coalesce(q.audio_url,''),'audioDurationSeconds',q.audio_duration_seconds,'imageUrl',coalesce(q.image_url,''),
    'displayOrder',q.display_order,'options',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',coalesce(o.authoring_id,o.id::text),'label',o.option_label,'text',coalesce(o.option_text,''))
      ORDER BY o.display_order,o.id) FROM question_options o WHERE o.question_id=q.id),'[]'::jsonb))) AS data,
  CASE WHEN k.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object('questionId',coalesce(q.authoring_id,q.id::text),
    'correctOptionId',coalesce(correct.authoring_id,correct.id::text),'explanation',k.explanation,
    'transcript',k.transcript,'translation',k.translation)) END AS answer_key
FROM questions q JOIN question_groups g ON g.id=q.question_group_id
LEFT JOIN test_question_answer_keys k ON k.question_id=q.id LEFT JOIN question_options correct ON correct.id=k.correct_option_id;

CREATE VIEW test_authoring_parts AS
SELECT p.test_version_id,p.part_number,jsonb_build_object('partNumber',p.part_number,'partName',p.title,
  'section',lower(p.section),'groupedMode',p.grouped_mode,'allowStandaloneSelection',p.allow_standalone_selection,
  'instructions',coalesce((SELECT string_agg(line,E'\n' ORDER BY pos) FROM jsonb_array_elements_text(p.instructions) WITH ORDINALITY i(line,pos)),''),
  'groups',coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',coalesce(g.authoring_id,g.id::text),
    'partNumber',g.part_number,'groupTitle',coalesce(g.group_title,''),'passageText',coalesce(g.passage_text,''),
    'passages',g.passages,'audioUrl',coalesce(g.audio_url,''),'audioDurationSeconds',g.audio_duration_seconds,
    'imageUrl',coalesce(g.image_url,''),'displayOrder',g.display_order,'questions',coalesce((SELECT jsonb_agg(q.data
      ORDER BY q.display_order,q.question_number) FROM test_authoring_questions q WHERE q.question_group_id=g.id),'[]'::jsonb)))
    ORDER BY g.display_order,g.id) FROM question_groups g WHERE g.test_part_id=p.id),'[]'::jsonb)) AS data
FROM test_parts p;
