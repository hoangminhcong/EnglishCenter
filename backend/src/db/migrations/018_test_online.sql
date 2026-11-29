ALTER TABLE test_attempts
  ADD COLUMN guest_session_hash TEXT,
  ADD COLUMN listening_just_completed_notice BOOLEAN NOT NULL DEFAULT false;
UPDATE test_attempts a SET user_id=s.user_id FROM student_profiles s
WHERE a.user_id IS NULL AND a.student_id=s.id AND s.user_id IS NOT NULL;
CREATE INDEX idx_test_attempts_guest_history ON test_attempts(guest_session_hash, test_id, started_at)
  WHERE guest_session_hash IS NOT NULL AND user_id IS NULL;
ALTER TABLE test_results ADD COLUMN reviews JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Recover existing review details from the attempt's immutable version and saved answers.
UPDATE test_results r SET reviews=coalesce((
  SELECT jsonb_object_agg(q.id,jsonb_build_object('questionId',q.id,'questionNumber',q.question_number,
    'partNumber',q.part_number,'selectedOptionId',s.selected_option_id,'correctOptionId',o.id,
    'isCorrect',coalesce(s.selected_option_id=o.id,false),'isFlagged',q.id=ANY(a.flagged_question_ids) OR coalesce(s.is_flagged,false),
    'explanation',k.explanation) || jsonb_strip_nulls(jsonb_build_object('transcript',k.transcript,'translation',k.translation)))
  FROM questions q JOIN test_question_answer_keys k ON k.question_id=q.id
  JOIN question_options o ON o.id=k.correct_option_id AND o.question_id=q.id
  LEFT JOIN student_answers s ON s.question_id=q.id AND s.attempt_id=a.id
  WHERE q.test_version_id=r.test_version_id AND q.part_number=ANY(a.selected_parts)
),'{}'::jsonb) FROM test_attempts a WHERE a.id=r.attempt_id;

UPDATE test_versions v SET metadata_snapshot=v.metadata_snapshot ||
  jsonb_build_object('sampleCheckAudioUrl',coalesce(d.sample_check_audio_url,''))
FROM test_definitions d WHERE d.id=v.test_id AND v.metadata_snapshot IS NOT NULL;

-- Only published, immutable question content is projected here. No answer-key join.
CREATE VIEW test_online_parts AS
SELECT p.test_version_id,p.part_number,jsonb_build_object(
  'id',p.id,'partNumber',p.part_number,'section',lower(p.section),'title',p.title,
  'englishTitle',p.english_title,'vietnameseTitle',p.vietnamese_title,'description',p.description,
  'instructions',p.instructions,'contentTypesLabel',p.content_types_label,'importantNotes',p.important_notes,
  'questionCount',groups.question_count,'standardToeicCount',p.standard_toeic_count,'suggestedMinutes',p.suggested_minutes,
  'allowStandaloneSelection',p.allow_standalone_selection,'displayOrder',p.display_order,'questionGroups',groups.items) AS data
FROM test_parts p
CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',g.id,'partNumber',g.part_number,'groupTitle',g.group_title,'passageText',g.passage_text,'passages',g.passages,
    'audioGroupId',g.id,'audioUrl',g.audio_url,'audioDurationSeconds',g.audio_duration_seconds,'imageUrl',g.image_url,
    'imageAlt',g.image_alt,'stimulus',g.stimulus_blocks,'questions',questions.items,'displayOrder',g.display_order
  )) ORDER BY g.display_order,g.id) AS items,sum(questions.n)::int AS question_count
  FROM question_groups g
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id',q.id,'partNumber',q.part_number,'questionNumber',q.question_number,'groupId',g.id,'questionText',q.question_text,
      'audioUrl',q.audio_url,'audioDurationSeconds',q.audio_duration_seconds,'imageUrl',q.image_url,'imageAlt',q.image_alt,
      'content',q.content_blocks,'displayOrder',q.display_order,'options',coalesce((
        SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',o.id,'label',o.option_label,'text',o.option_text,
          'imageUrl',o.image_url,'content',o.content_blocks || CASE WHEN nullif(o.audio_url,'') IS NULL THEN '[]'::jsonb
          ELSE jsonb_build_array(jsonb_build_object('type','audio','id',o.id,'url',o.audio_url)) END))
          ORDER BY o.display_order,o.option_label) FROM question_options o WHERE o.question_id=q.id),'[]'::jsonb)
    )) ORDER BY q.display_order,q.question_number) AS items,count(*) AS n
    FROM questions q WHERE q.question_group_id=g.id AND q.test_version_id=p.test_version_id
  ) questions
  WHERE g.test_part_id=p.id AND g.test_version_id=p.test_version_id AND questions.n>0
) groups WHERE groups.items IS NOT NULL;

CREATE VIEW test_online_versions AS
SELECT v.id,v.test_id,v.conversion_version_id,v.score_scale_version_id,d.slug AS current_slug,
  (d.is_active AND d.deleted_at IS NULL AND d.status='PUBLISHED' AND v.status='PUBLISHED'
   AND d.active_version_number=v.version_number) AS visible,
  coalesce(v.metadata_snapshot,a.metadata) AS metadata,v.total_questions,d.created_at,
  coalesce(v.metadata_snapshot->>'sampleCheckAudioUrl',d.sample_check_audio_url,'') AS sample_audio,
  greatest(d.attempts_count,(SELECT count(*)::int FROM test_attempts t WHERE t.test_id=d.id)) AS attempts_count
FROM test_versions v JOIN test_definitions d ON d.id=v.test_id
LEFT JOIN test_authoring_definitions a ON a.id=d.id
WHERE d.test_type IN ('FULL_TEST','MINI_TEST','PART_PRACTICE') AND v.status IN ('PUBLISHED','ARCHIVED');

CREATE VIEW test_online_attempt_records AS
SELECT a.id,a.test_id,a.user_id,a.guest_session_hash,a.started_at,a.status,v.current_slug,
  jsonb_strip_nulls(jsonb_build_object('id',a.id,'studentId',a.user_id,'testId',a.test_version_id,
    'testSlug',v.metadata->>'slug','testCode',v.metadata->>'code','testTitle',v.metadata->>'title',
    'practiceMode',lower(a.practice_mode),'selectedParts',a.selected_parts,'selectedDuration',a.selected_duration_minutes,
    'startedAt',a.started_at,'deadlineAt',a.deadline_at,'timerPausedAt',a.timer_paused_at,'submittedAt',a.submitted_at,
    'status',CASE WHEN a.status='DISCARDED' THEN 'expired' ELSE lower(a.status) END,
    'answers',coalesce((SELECT jsonb_object_agg(s.question_id,s.selected_option_id) FROM student_answers s
      WHERE s.attempt_id=a.id AND s.selected_option_id IS NOT NULL),'{}'::jsonb),
    'flaggedQuestionIds',a.flagged_question_ids,'audioStates',a.audio_states,'introducedParts',a.introduced_parts,
    'currentPartNumber',a.current_part_number,'currentStage',lower(a.current_stage),'currentQuestionId',a.current_question_id,
    'listeningCompleted',a.listening_completed,'listeningJustCompletedNotice',a.listening_just_completed_notice)) AS attempt
FROM test_attempts a JOIN test_online_versions v ON v.id=a.test_version_id;

CREATE VIEW test_online_result_records AS
SELECT r.attempt_id,jsonb_build_object('attemptId',r.attempt_id,'testId',r.test_version_id,
  'isFullTestScoreEligible',r.is_full_test_score_eligible,'actualDurationSeconds',r.actual_duration_seconds,
  'totalQuestions',r.total_questions,'answeredCount',r.answered_count,'correctCount',r.correct_count,
  'incorrectCount',r.incorrect_count,'unansweredCount',r.unanswered_count,'accuracyPercent',r.accuracy_percent,
  'listeningCorrect',r.listening_correct,'listeningTotal',r.listening_total,'readingCorrect',r.reading_correct,
  'readingTotal',r.reading_total,'convertedListeningScore',r.converted_listening_score,
  'convertedReadingScore',r.converted_reading_score,'convertedTotalScore',r.converted_total_score,
  'partStats',r.part_stats,'strongParts',r.strong_parts,'improvementParts',r.improvement_parts,
  'reviews',r.reviews,'status',lower(r.status),'submittedAt',r.submitted_at) AS metrics
FROM test_results r;
