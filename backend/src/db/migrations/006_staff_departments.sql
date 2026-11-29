-- Staff profile types accepted by each department in the shared staff-web catalog.
ALTER TABLE departments ADD COLUMN profile_types TEXT[] NOT NULL DEFAULT ARRAY['EMPLOYEE']::text[]
  CHECK (cardinality(profile_types) > 0 AND profile_types <@ ARRAY['EMPLOYEE', 'TEACHER']::text[]);

INSERT INTO departments (code, name) VALUES
  ('dept-board', 'Ban Giám đốc & Quản trị Hệ thống'),
  ('dept-sales', 'Phòng Tư vấn Tuyển sinh'),
  ('dept-accounting', 'Phòng Kế toán – Học phí'),
  ('dept-academic', 'Phòng Giáo vụ Đào tạo'),
  ('dept-hr-academic', 'Phòng Nhân sự – Giáo vụ'),
  ('dept-hr', 'Phòng Hành chính – Nhân sự'),
  ('dept-teaching', 'Tổ Chuyên môn TOEIC')
ON CONFLICT (code) DO NOTHING;

UPDATE departments SET profile_types = ARRAY['EMPLOYEE', 'TEACHER'] WHERE code = 'dept-teaching';
