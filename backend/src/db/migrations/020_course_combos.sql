CREATE TABLE course_combos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL CHECK (btrim(name) <> ''),
  tuition_vnd BIGINT NOT NULL CHECK (tuition_vnd BETWEEN 0 AND 9007199254740991),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_course_combos_name ON course_combos (lower(btrim(name)));
CREATE TRIGGER trg_course_combos_updated_at BEFORE UPDATE ON course_combos
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE course_combo_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  combo_id UUID NOT NULL REFERENCES course_combos(id) ON DELETE RESTRICT,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (combo_id, position),
  UNIQUE (combo_id, course_id)
);

CREATE INDEX idx_course_combo_items_course ON course_combo_items(course_id);
