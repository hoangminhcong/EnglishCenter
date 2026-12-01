ALTER TABLE course_catalogs
  ADD COLUMN min_entry_score INTEGER CHECK (min_entry_score BETWEEN 0 AND 990),
  ADD COLUMN passing_score INTEGER CHECK (passing_score BETWEEN 0 AND 990);
