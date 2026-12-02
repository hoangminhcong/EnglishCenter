-- Store reference openings without creating enrollable classes or assigning a year.
CREATE TABLE opening_schedule_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  day SMALLINT CHECK (day BETWEEN 1 AND 31),
  class_label VARCHAR(100) NOT NULL,
  study_days VARCHAR(100) NOT NULL,
  time_label VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (course_id, branch_id, month, day, class_label, study_days, time_label)
);

CREATE TRIGGER trg_opening_schedule_references_updated_at
BEFORE UPDATE ON opening_schedule_references FOR EACH ROW EXECUTE FUNCTION set_updated_at();
