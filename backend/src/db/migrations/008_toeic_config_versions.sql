-- TOEIC configuration: keep scale IDs already referenced by tests and results.
ALTER TABLE score_scale_versions
  ADD COLUMN listening_min INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN listening_max INTEGER NOT NULL DEFAULT 495,
  ADD COLUMN reading_min INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN reading_max INTEGER NOT NULL DEFAULT 495,
  ADD COLUMN total_min INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN total_max INTEGER NOT NULL DEFAULT 990,
  ADD COLUMN speaking_min INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN speaking_max INTEGER NOT NULL DEFAULT 200,
  ADD COLUMN writing_min INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN writing_max INTEGER NOT NULL DEFAULT 200,
  ADD COLUMN effective_from DATE,
  ADD COLUMN effective_to DATE,
  ADD COLUMN verified_source TEXT NOT NULL DEFAULT '',
  ADD CONSTRAINT chk_scale_bounds CHECK (
    listening_min BETWEEN 0 AND listening_max AND reading_min BETWEEN 0 AND reading_max
    AND total_min BETWEEN 0 AND total_max AND speaking_min BETWEEN 0 AND speaking_max
    AND writing_min BETWEEN 0 AND writing_max),
  ADD CONSTRAINT chk_scale_dates CHECK (effective_to IS NULL OR effective_to >= effective_from);

ALTER TABLE toeic_milestones
  ADD COLUMN version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number > 0),
  ADD COLUMN description TEXT NOT NULL DEFAULT '',
  ADD COLUMN applicability_scope VARCHAR(32) NOT NULL DEFAULT 'NEW_ENROLLMENTS_ONLY'
    CHECK (applicability_scope IN ('NEW_COURSES_ONLY','NEW_ENROLLMENTS_ONLY'));

CREATE TABLE toeic_conversion_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_code VARCHAR(64) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  scale_version_id UUID NOT NULL REFERENCES score_scale_versions(id) ON DELETE RESTRICT,
  verified_source TEXT NOT NULL CHECK (length(trim(verified_source)) > 0),
  effective_from DATE NOT NULL,
  conversion_rows JSONB NOT NULL CHECK (jsonb_typeof(conversion_rows) = 'array' AND jsonb_array_length(conversion_rows) > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_toeic_conversion_single_active ON toeic_conversion_versions (status) WHERE status='ACTIVE';

CREATE TRIGGER trg_toeic_conversion_versions_updated_at
BEFORE UPDATE ON toeic_conversion_versions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A published test can pin its conversion even after another version is activated.
ALTER TABLE test_versions ADD COLUMN conversion_version_id UUID
  REFERENCES toeic_conversion_versions(id) ON DELETE RESTRICT;

-- The current definition stays in toeic_milestones. Edits retain the previous revision.
CREATE TABLE toeic_milestone_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id UUID NOT NULL REFERENCES toeic_milestones(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  definition JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (milestone_id, version_number)
);

CREATE INDEX idx_course_catalogs_milestone ON course_catalogs (milestone_id) WHERE deleted_at IS NULL;
