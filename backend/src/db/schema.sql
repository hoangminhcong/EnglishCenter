CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Hệ thống cơ sở (Branches)
CREATE TABLE branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  short_label VARCHAR(100) NOT NULL,
  address TEXT NOT NULL,
  district VARCHAR(120) NOT NULL,
  city VARCHAR(120) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  email VARCHAR(255),
  working_hours VARCHAR(255),
  lat NUMERIC(9, 6) NOT NULL DEFAULT 0,
  lng NUMERIC(9, 6) NOT NULL DEFAULT 0,
  map_url TEXT,
  image_url TEXT,
  study_mode VARCHAR(20) NOT NULL DEFAULT 'OFFLINE'
    CHECK (study_mode IN ('ONLINE', 'OFFLINE')),
  show_on_map BOOLEAN NOT NULL DEFAULT true,
  show_in_schedule BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_branches_active_order ON branches (is_active, display_order);

CREATE TRIGGER trg_branches_updated_at
BEFORE UPDATE ON branches
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. Danh mục phòng ban nội bộ (Departments)
CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_departments_updated_at
BEFORE UPDATE ON departments
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Vai trò hệ thống (Roles)
CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE
    CHECK (code IN ('ADMIN', 'STUDENT')),
  name VARCHAR(120) NOT NULL,
  portal_type VARCHAR(20) NOT NULL
    CHECK (portal_type IN ('STAFF', 'CLIENT')),
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_roles_updated_at
BEFORE UPDATE ON roles
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4. Danh mục quyền chi tiết module.action (Permissions)
CREATE TABLE permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(100) NOT NULL UNIQUE,
  module VARCHAR(60) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_permissions_module ON permissions (module);

CREATE TRIGGER trg_permissions_updated_at
BEFORE UPDATE ON permissions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Gán quyền vào vai trò (Role Permissions)
CREATE TABLE role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_role_permissions UNIQUE (role_id, permission_id)
);

CREATE INDEX idx_role_permissions_permission_id ON role_permissions (permission_id);

CREATE TRIGGER trg_role_permissions_updated_at
BEFORE UPDATE ON role_permissions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 6. Tài khoản đăng nhập hợp nhất (User Accounts)
CREATE TABLE user_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(64) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  account_type VARCHAR(20) NOT NULL
    CHECK (account_type IN ('STAFF', 'STUDENT')),
  status VARCHAR(40) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN (
      'PENDING_ACTIVATION',
      'ACTIVE',
      'LOCKED',
      'DISABLED',
      'PASSWORD_RESET_REQUIRED'
    )),
  provisioning_method VARCHAR(30) NOT NULL DEFAULT 'SELF_REGISTER'
    CHECK (provisioning_method IN ('INVITE_LINK', 'TEMPORARY_PASSWORD', 'SELF_REGISTER')),
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  invitation_sent_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_user_accounts_type_status ON user_accounts (account_type, status);

CREATE TRIGGER trg_user_accounts_updated_at
BEFORE UPDATE ON user_accounts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 7. Phiên đăng nhập & Token thách thức bảo mật (Auth Sessions)
CREATE TABLE auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  token_type VARCHAR(30) NOT NULL
    CHECK (token_type IN ('SESSION', 'REFRESH', 'PASSWORD_CHALLENGE', 'PASSWORD_RESET', 'INVITE')),
  ip_address VARCHAR(64),
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_auth_sessions_user_active ON auth_sessions (user_id, token_type, expires_at)
  WHERE revoked_at IS NULL;

CREATE TRIGGER trg_auth_sessions_updated_at
BEFORE UPDATE ON auth_sessions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 8. Phân công vai trò & Phạm vi dữ liệu DataScope (User Role Assignments)
CREATE TABLE user_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  scope_type VARCHAR(20) NOT NULL DEFAULT 'OWN'
    CHECK (scope_type IN ('OWN', 'TEAM', 'BRANCH', 'ALL')),
  scope_ids UUID[] NOT NULL DEFAULT '{}',
  assigned_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  reason TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_role_assignment UNIQUE (user_id, role_id)
);

CREATE INDEX idx_user_role_assignments_user ON user_role_assignments (user_id) WHERE is_active = true;

CREATE TRIGGER trg_user_role_assignments_updated_at
BEFORE UPDATE ON user_role_assignments
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 9. Nhật ký kiểm toán tài khoản & phân quyền (Account Audit Logs)
CREATE TABLE account_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  action_type VARCHAR(50) NOT NULL
    CHECK (action_type IN (
      'ACCOUNT_CREATED',
      'PROFILE_UPDATED',
      'ROLE_UPDATED',
      'ACCOUNT_LOCKED',
      'ACCOUNT_UNLOCKED',
      'ACCOUNT_DISABLED',
      'INVITATION_RESENT',
      'PASSWORD_RESET_REQUESTED',
      'FIRST_LOGIN_PASSWORD_CHANGED',
      'OWN_PASSWORD_CHANGED',
      'OWN_PROFILE_UPDATED'
    )),
  previous_summary TEXT,
  next_summary TEXT NOT NULL,
  reason TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_account_audit_logs_target ON account_audit_logs (target_user_id, occurred_at DESC);

CREATE TRIGGER trg_account_audit_logs_updated_at
BEFORE UPDATE ON account_audit_logs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 10. Hồ sơ nhân sự & giảng viên (Employee Profiles)
CREATE TABLE employee_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES user_accounts(id) ON DELETE RESTRICT,
  employee_code VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  email VARCHAR(255) NOT NULL,
  profile_type VARCHAR(20) NOT NULL
    CHECK (profile_type IN ('EMPLOYEE', 'TEACHER')),
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  job_title VARCHAR(150),
  verified_toeic_score INTEGER CHECK (verified_toeic_score IS NULL OR (verified_toeic_score >= 0 AND verified_toeic_score <= 990)),
  specializations TEXT[] NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'INACTIVE')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_employee_profiles_branch_type ON employee_profiles (branch_id, profile_type, status);

CREATE TRIGGER trg_employee_profiles_updated_at
BEFORE UPDATE ON employee_profiles
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 11. Phiên bản thang điểm quy đổi TOEIC (Score Scale Versions)
CREATE TABLE score_scale_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_code VARCHAR(64) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  skill_category VARCHAR(30) NOT NULL DEFAULT 'LISTENING_READING'
    CHECK (skill_category IN ('LISTENING_READING', 'SPEAKING', 'WRITING', 'SPEAKING_WRITING')),
  conversion_table JSONB NOT NULL DEFAULT '[]'::jsonb,
  note TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_score_scale_versions_updated_at
BEFORE UPDATE ON score_scale_versions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 12. Mốc mục tiêu đầu ra TOEIC (TOEIC Milestones)
CREATE TABLE toeic_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  label VARCHAR(150) NOT NULL,
  skill_category VARCHAR(30) NOT NULL DEFAULT 'LISTENING_READING'
    CHECK (skill_category IN ('LISTENING_READING', 'SPEAKING', 'WRITING', 'SPEAKING_WRITING')),
  min_score INTEGER NOT NULL DEFAULT 0 CHECK (min_score >= 0),
  target_score INTEGER NOT NULL CHECK (target_score >= 0),
  scale_version_id UUID REFERENCES score_scale_versions(id) ON DELETE RESTRICT,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_toeic_milestones_updated_at
BEFORE UPDATE ON toeic_milestones
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 13. Danh mục khóa học (Course Catalogs)
CREATE TABLE course_catalogs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  slug VARCHAR(150) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  schedule_title VARCHAR(200) NOT NULL DEFAULT '',
  schedule_subtitle VARCHAR(255) NOT NULL DEFAULT '',
  target_score_label VARCHAR(120) NOT NULL,
  milestone_id UUID REFERENCES toeic_milestones(id) ON DELETE RESTRICT,
  skill_category VARCHAR(30) NOT NULL DEFAULT 'LISTENING_READING'
    CHECK (skill_category IN ('LISTENING_READING', 'SPEAKING', 'WRITING', 'SPEAKING_WRITING')),
  level_label VARCHAR(100),
  short_description TEXT,
  description TEXT NOT NULL DEFAULT '',
  highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  banner_image_url TEXT,
  listed_tuition_vnd BIGINT NOT NULL DEFAULT 0 CHECK (listed_tuition_vnd >= 0),
  duration_label VARCHAR(120),
  sessions_count INTEGER CHECK (sessions_count IS NULL OR sessions_count > 0),
  introduction JSONB,
  benefits JSONB,
  expected_outcomes JSONB,
  teaching_method JSONB,
  curriculum JSONB,
  gallery JSONB,
  testimonials JSONB,
  faqs JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED')),
  is_featured BOOLEAN NOT NULL DEFAULT false,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_course_catalogs_status_order ON course_catalogs (status, display_order);

CREATE TRIGGER trg_course_catalogs_updated_at
BEFORE UPDATE ON course_catalogs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 14. Chính sách học phí & ưu đãi theo hiệu lực thời gian (Tuition Policies)
CREATE TABLE tuition_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_code VARCHAR(64) NOT NULL UNIQUE,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  listed_tuition_vnd BIGINT NOT NULL CHECK (listed_tuition_vnd >= 0),
  discount_program_name VARCHAR(200),
  discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
  discount_amount_vnd BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount_vnd >= 0),
  net_tuition_vnd BIGINT NOT NULL CHECK (net_tuition_vnd >= 0),
  effective_from DATE NOT NULL,
  effective_to DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'EXPIRED', 'ARCHIVED')),
  note TEXT,
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_tuition_policy_dates CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX idx_tuition_policies_course_effective ON tuition_policies (course_id, status, effective_from DESC);

CREATE TRIGGER trg_tuition_policies_updated_at
BEFORE UPDATE ON tuition_policies
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 15. Phiên bản khung chương trình giảng dạy theo buổi (Course Syllabus Versions)
CREATE TABLE course_syllabus_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  version_code VARCHAR(64) NOT NULL,
  effective_from DATE NOT NULL,
  summary_note TEXT NOT NULL DEFAULT '',
  sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
  updated_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_course_syllabus_version UNIQUE (course_id, version_code)
);

CREATE TRIGGER trg_course_syllabus_versions_updated_at
BEFORE UPDATE ON course_syllabus_versions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- Migration 002: Public CMS, Center Classes & Student Profiles
-- =============================================================================

-- 16. Thông tin thương hiệu & cấu hình trung tâm (Center Info - Singleton)
CREATE TABLE center_info (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton_key VARCHAR(20) NOT NULL UNIQUE DEFAULT 'DEFAULT'
    CHECK (singleton_key = 'DEFAULT'),
  name VARCHAR(200) NOT NULL,
  slogan VARCHAR(300) NOT NULL DEFAULT '',
  hotline VARCHAR(50) NOT NULL,
  hotline_href VARCHAR(80) NOT NULL DEFAULT '',
  email VARCHAR(255) NOT NULL,
  address TEXT NOT NULL,
  working_hours JSONB NOT NULL DEFAULT '[]'::jsonb,
  social_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  fanpage_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  copyright_text VARCHAR(255) NOT NULL DEFAULT '',
  updated_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_center_info_updated_at
BEFORE UPDATE ON center_info
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 17. Tin tức, Thông báo & Bài viết chuyên môn (News Posts & Articles)
CREATE TABLE news_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(200) NOT NULL UNIQUE,
  title VARCHAR(300) NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  content_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  category VARCHAR(60) NOT NULL,
  sub_category_tag VARCHAR(120),
  thumbnail_url TEXT NOT NULL DEFAULT '',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  author_name VARCHAR(150) NOT NULL DEFAULT 'English Center',
  published_date DATE,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'HIDDEN', 'ARCHIVED')),
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_news_posts_public_list ON news_posts (status, category, published_date DESC)
  WHERE is_active = true;

CREATE TRIGGER trg_news_posts_updated_at
BEFORE UPDATE ON news_posts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 18. Tin tuyển dụng nhân sự & giảng viên (Job Posts)
CREATE TABLE job_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(200) NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  position VARCHAR(150) NOT NULL,
  employment_type VARCHAR(40) NOT NULL
    CHECK (employment_type IN ('FULL_TIME', 'PART_TIME', 'INTERNSHIP', 'COLLABORATOR')),
  salary_label VARCHAR(150) NOT NULL DEFAULT '',
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  location_label VARCHAR(255) NOT NULL,
  deadline DATE NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  description JSONB NOT NULL DEFAULT '[]'::jsonb,
  requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  benefits JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED')),
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_job_posts_status_deadline ON job_posts (status, deadline DESC)
  WHERE is_active = true;

CREATE TRIGGER trg_job_posts_updated_at
BEFORE UPDATE ON job_posts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 19. Lớp học mở theo đợt & Lịch khai giảng (Classes)
CREATE TABLE classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_code VARCHAR(64) NOT NULL UNIQUE,
  class_name VARCHAR(200) NOT NULL,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  teacher_id UUID REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  syllabus_version_id UUID REFERENCES course_syllabus_versions(id) ON DELETE RESTRICT,
  study_mode VARCHAR(20) NOT NULL DEFAULT 'OFFLINE'
    CHECK (study_mode IN ('OFFLINE', 'ONLINE')),
  class_type_label VARCHAR(100),
  start_date DATE NOT NULL,
  end_date DATE,
  study_days VARCHAR(100) NOT NULL,
  start_time VARCHAR(10) NOT NULL,
  end_time VARCHAR(10) NOT NULL,
  room_label VARCHAR(100),
  max_students INTEGER NOT NULL DEFAULT 25 CHECK (max_students > 0),
  enrolled_students INTEGER NOT NULL DEFAULT 0 CHECK (enrolled_students >= 0),
  registration_deadline DATE,
  is_published_on_web BOOLEAN NOT NULL DEFAULT false,
  status VARCHAR(20) NOT NULL DEFAULT 'UPCOMING'
    CHECK (status IN ('UPCOMING', 'OPEN', 'FULL', 'ONGOING', 'COMPLETED', 'CANCELLED')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_classes_dates CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE INDEX idx_classes_schedule_lookup ON classes (branch_id, course_id, status, start_date);
CREATE INDEX idx_classes_teacher ON classes (teacher_id, status);

CREATE TRIGGER trg_classes_updated_at
BEFORE UPDATE ON classes
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 20. Hồ sơ học viên (Student Profiles)
CREATE SEQUENCE student_code_number;
CREATE TABLE student_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES user_accounts(id) ON DELETE RESTRICT,
  student_code VARCHAR(50) NOT NULL UNIQUE DEFAULT ('HV-' || extract(year FROM now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::text || '-' || to_char(nextval('student_code_number'),'FM000000')),
  full_name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  email VARCHAR(255),
  date_of_birth DATE,
  school_or_work VARCHAR(255),
  avatar_url TEXT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  current_course_id UUID REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  current_class_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  entry_lc_score INTEGER NOT NULL DEFAULT 0 CHECK (entry_lc_score >= 0),
  entry_rc_score INTEGER NOT NULL DEFAULT 0 CHECK (entry_rc_score >= 0),
  entry_total_score INTEGER NOT NULL DEFAULT 0 CHECK (entry_total_score >= 0),
  goal_lc_score INTEGER NOT NULL DEFAULT 0 CHECK (goal_lc_score >= 0),
  goal_rc_score INTEGER NOT NULL DEFAULT 0 CHECK (goal_rc_score >= 0),
  goal_total_score INTEGER NOT NULL DEFAULT 0 CHECK (goal_total_score >= 0),
  commitment_summary JSONB,
  expected_start_month VARCHAR(7),
  status VARCHAR(30) NOT NULL DEFAULT 'WAITING_PLACEMENT'
    CHECK (status IN ('WAITING_PLACEMENT', 'STUDYING', 'HOLD', 'COMPLETED', 'DROPPED')),
  note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_student_profiles_branch_status ON student_profiles (branch_id, status);
CREATE INDEX idx_student_profiles_phone ON student_profiles (phone);
CREATE INDEX idx_student_profiles_current_class ON student_profiles (current_class_id);

CREATE TRIGGER trg_student_profiles_updated_at
BEFORE UPDATE ON student_profiles
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 21. Bảng vàng vinh danh thành tích học viên (Student Achievements)
CREATE TABLE student_achievements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(200) NOT NULL UNIQUE,
  student_id UUID REFERENCES student_profiles(id) ON DELETE RESTRICT,
  display_student_name VARCHAR(150) NOT NULL,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  exam_year INTEGER NOT NULL CHECK (exam_year >= 2000 AND exam_year <= 2100),
  listening_score INTEGER NOT NULL CHECK (listening_score >= 0 AND listening_score <= 495),
  reading_score INTEGER NOT NULL CHECK (reading_score >= 0 AND reading_score <= 495),
  total_score INTEGER NOT NULL CHECK (total_score >= 0 AND total_score <= 990),
  certificate_image_url TEXT,
  share_quote TEXT NOT NULL DEFAULT '',
  public_consent_granted BOOLEAN NOT NULL DEFAULT false,
  consent_revoked_at TIMESTAMPTZ,
  published_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'HIDDEN', 'ARCHIVED')),
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_achievement_consent_required CHECK (status <> 'PUBLISHED' OR public_consent_granted = true)
);

CREATE INDEX idx_student_achievements_public ON student_achievements (status, total_score DESC, published_date DESC)
  WHERE is_active = true AND public_consent_granted = true;

CREATE TRIGGER trg_student_achievements_updated_at
BEFORE UPDATE ON student_achievements
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 38. Lịch buổi học thực tế của lớp (Schedule Sessions)
CREATE TABLE schedule_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  teacher_id UUID REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  session_number INTEGER NOT NULL CHECK (session_number > 0),
  week_index INTEGER NOT NULL DEFAULT 1 CHECK (week_index > 0),
  session_date DATE NOT NULL,
  start_time VARCHAR(10) NOT NULL,
  end_time VARCHAR(10) NOT NULL,
  room_label VARCHAR(100),
  activity_type VARCHAR(20) NOT NULL DEFAULT 'CLASS'
    CHECK (activity_type IN ('CLASS', 'REVIEW', 'DEMO', 'MID', 'FINAL')),
  official_title VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED'
    CHECK (status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_schedule_session_number UNIQUE (class_id, session_number)
);

CREATE INDEX idx_schedule_sessions_class_date ON schedule_sessions (class_id, session_date);
CREATE INDEX idx_schedule_sessions_teacher_date ON schedule_sessions (teacher_id, session_date);

CREATE TRIGGER trg_schedule_sessions_updated_at
BEFORE UPDATE ON schedule_sessions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 47. Kho tài liệu học tập (Learning Materials)
CREATE TABLE learning_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  slug VARCHAR(200) NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  file_type VARCHAR(30) NOT NULL
    CHECK (file_type IN ('PDF', 'DOCX', 'PPTX', 'XLSX', 'AUDIO', 'VIDEO', 'IMAGE', 'ZIP', 'ARTICLE')),
  file_url TEXT NOT NULL,
  file_size_label VARCHAR(50),
  thumbnail_url TEXT,
  access_scope VARCHAR(25) NOT NULL DEFAULT 'PUBLIC'
    CHECK (access_scope IN ('PUBLIC', 'ALL_STUDENTS', 'BY_COURSE', 'BY_CLASS', 'BY_GROUP')),
  course_id UUID REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  class_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_learning_materials_scope_status ON learning_materials (access_scope, status)
  WHERE is_active = true;

CREATE TRIGGER trg_learning_materials_updated_at
BEFORE UPDATE ON learning_materials
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 48. Danh mục cố định Khu tự học Study Zone (Study Zone Categories - 3 locked slugs)
CREATE TABLE study_zone_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(30) NOT NULL UNIQUE
    CHECK (slug IN ('grammar', 'vocabulary', 'listening')),
  title VARCHAR(120) NOT NULL,
  subtitle VARCHAR(255) NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  display_order INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_study_zone_categories_updated_at
BEFORE UPDATE ON study_zone_categories
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 49. Chủ đề tự học Study Zone (Study Zone Topics)
CREATE TABLE study_zone_topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES study_zone_categories(id) ON DELETE RESTRICT,
  slug VARCHAR(150) NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL,
  short_description TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  level_label VARCHAR(80) NOT NULL,
  lessons_count INTEGER,
  words_count INTEGER,
  duration_label VARCHAR(80),
  listening_type VARCHAR(100),
  order_number INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_study_zone_topics_cat_order ON study_zone_topics (category_id, status, order_number);

CREATE TRIGGER trg_study_zone_topics_updated_at
BEFORE UPDATE ON study_zone_topics
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 50. Chủ điểm con Study Zone (Study Zone Sub Topics)
CREATE TABLE study_zone_sub_topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id UUID NOT NULL REFERENCES study_zone_topics(id) ON DELETE RESTRICT,
  title VARCHAR(255) NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_study_zone_sub_topics_topic ON study_zone_sub_topics (topic_id, display_order);

CREATE TRIGGER trg_study_zone_sub_topics_updated_at
BEFORE UPDATE ON study_zone_sub_topics
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 51. Bài luyện tập Study Zone (Study Zone Exercises)
CREATE TABLE study_zone_exercises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id UUID NOT NULL REFERENCES study_zone_topics(id) ON DELETE RESTRICT,
  sub_topic_id UUID REFERENCES study_zone_sub_topics(id) ON DELETE RESTRICT,
  title VARCHAR(200) NOT NULL,
  subtitle VARCHAR(255) NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  level_label VARCHAR(80) NOT NULL,
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  instructions TEXT NOT NULL DEFAULT '',
  display_order INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_study_zone_exercises_topic ON study_zone_exercises (topic_id, status, display_order);

CREATE TRIGGER trg_study_zone_exercises_updated_at
BEFORE UPDATE ON study_zone_exercises
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 52. Câu hỏi hiển thị Study Zone - không chứa đáp án (Study Zone Questions)
CREATE TABLE study_zone_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id UUID NOT NULL REFERENCES study_zone_exercises(id) ON DELETE RESTRICT,
  question_text TEXT,
  audio_url TEXT,
  audio_duration_seconds INTEGER CHECK (audio_duration_seconds IS NULL OR audio_duration_seconds >= 0),
  image_url TEXT,
  image_alt VARCHAR(255),
  content_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  difficulty_label VARCHAR(80),
  display_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_study_zone_questions_exercise ON study_zone_questions (exercise_id, display_order);

CREATE TRIGGER trg_study_zone_questions_updated_at
BEFORE UPDATE ON study_zone_questions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 53. Đáp án & lời giải tách riêng Study Zone (Study Zone Answer Keys)
CREATE TABLE study_zone_answer_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL UNIQUE REFERENCES study_zone_questions(id) ON DELETE RESTRICT,
  correct_option_id VARCHAR(64) NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  audio_transcript TEXT,
  audio_translation TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_study_zone_answer_keys_updated_at
BEFORE UPDATE ON study_zone_answer_keys
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 54. Lịch sử nộp bài luyện tập Study Zone (Study Zone Attempts)
CREATE TABLE study_zone_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id UUID NOT NULL REFERENCES study_zone_exercises(id) ON DELETE RESTRICT,
  user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_questions INTEGER NOT NULL CHECK (total_questions >= 0),
  answered_count INTEGER NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
  correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  score_ten NUMERIC(4, 2) NOT NULL DEFAULT 0,
  accuracy_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_study_zone_attempts_user ON study_zone_attempts (user_id, submitted_at DESC);

CREATE TRIGGER trg_study_zone_attempts_updated_at
BEFORE UPDATE ON study_zone_attempts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 55. Đầu mục đề thi TOEIC Online (Test Definitions)
CREATE TABLE test_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  slug VARCHAR(200) NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL,
  collection_group VARCHAR(120) NOT NULL DEFAULT '',
  skill_category VARCHAR(30) NOT NULL DEFAULT 'LISTENING_READING'
    CHECK (skill_category IN ('LISTENING_READING', 'SPEAKING_WRITING')),
  test_type VARCHAR(30) NOT NULL DEFAULT 'FULL_TEST'
    CHECK (test_type IN ('FULL_TEST', 'MINI_TEST', 'PART_PRACTICE', 'PLACEMENT_TEST')),
  difficulty_label VARCHAR(80) NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 120 CHECK (duration_minutes > 0),
  standard_total_questions INTEGER NOT NULL DEFAULT 200 CHECK (standard_total_questions > 0),
  allow_part_selection BOOLEAN NOT NULL DEFAULT true,
  available_duration_options INTEGER[] NOT NULL DEFAULT '{15,30,45,60,90,120}',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  general_instructions JSONB NOT NULL DEFAULT '[]'::jsonb,
  sample_check_audio_url TEXT,
  active_version_number INTEGER NOT NULL DEFAULT 1 CHECK (active_version_number >= 1),
  score_scale_version_id UUID REFERENCES score_scale_versions(id) ON DELETE RESTRICT,
  attempts_count INTEGER NOT NULL DEFAULT 0 CHECK (attempts_count >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'HIDDEN', 'ARCHIVED')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_test_definitions_status_group ON test_definitions (status, collection_group)
  WHERE is_active = true;

CREATE TRIGGER trg_test_definitions_updated_at
BEFORE UPDATE ON test_definitions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 56. Phiên bản bất biến của đề thi (Test Versions)
CREATE TABLE test_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id UUID NOT NULL REFERENCES test_definitions(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  version_code VARCHAR(80) NOT NULL,
  score_scale_version_id UUID REFERENCES score_scale_versions(id) ON DELETE RESTRICT,
  total_questions INTEGER NOT NULL DEFAULT 0 CHECK (total_questions >= 0),
  change_note TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  published_at TIMESTAMPTZ,
  published_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_test_version_number UNIQUE (test_id, version_number)
);

CREATE INDEX idx_test_versions_test_status ON test_versions (test_id, status, version_number DESC);

CREATE TRIGGER trg_test_versions_updated_at
BEFORE UPDATE ON test_versions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 57. Cấu trúc Part 1..7 trong một phiên bản đề (Test Parts)
CREATE TABLE test_parts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_version_id UUID NOT NULL REFERENCES test_versions(id) ON DELETE RESTRICT,
  part_number SMALLINT NOT NULL CHECK (part_number BETWEEN 1 AND 7),
  section VARCHAR(20) NOT NULL
    CHECK (section IN ('LISTENING', 'READING')),
  title VARCHAR(100) NOT NULL,
  english_title VARCHAR(150) NOT NULL,
  vietnamese_title VARCHAR(150) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content_types_label VARCHAR(200) NOT NULL DEFAULT '',
  instructions JSONB NOT NULL DEFAULT '[]'::jsonb,
  important_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  question_count INTEGER NOT NULL DEFAULT 0 CHECK (question_count >= 0),
  standard_toeic_count INTEGER NOT NULL DEFAULT 0 CHECK (standard_toeic_count >= 0),
  suggested_minutes INTEGER NOT NULL DEFAULT 0 CHECK (suggested_minutes >= 0),
  grouped_mode BOOLEAN NOT NULL DEFAULT false,
  allow_standalone_selection BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_test_part_per_version UNIQUE (test_version_id, part_number)
);

CREATE TRIGGER trg_test_parts_updated_at
BEFORE UPDATE ON test_parts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 58. Cụm ngữ liệu / hội thoại / đoạn văn dùng chung (Question Groups)
CREATE TABLE question_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_version_id UUID NOT NULL REFERENCES test_versions(id) ON DELETE RESTRICT,
  test_part_id UUID NOT NULL REFERENCES test_parts(id) ON DELETE RESTRICT,
  part_number SMALLINT NOT NULL CHECK (part_number BETWEEN 1 AND 7),
  group_title VARCHAR(255),
  audio_group_key VARCHAR(100),
  passage_title VARCHAR(255),
  passage_text TEXT,
  passages JSONB NOT NULL DEFAULT '[]'::jsonb,
  audio_url TEXT,
  audio_duration_seconds INTEGER CHECK (audio_duration_seconds IS NULL OR audio_duration_seconds >= 0),
  image_url TEXT,
  image_alt VARCHAR(255),
  stimulus_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  display_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_question_groups_version_part ON question_groups (test_version_id, part_number, display_order);

CREATE TRIGGER trg_question_groups_updated_at
BEFORE UPDATE ON question_groups
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 59. Câu hỏi đề thi TOEIC công khai lúc làm bài (Questions - Zero Answer Key Leak)
CREATE TABLE questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_version_id UUID NOT NULL REFERENCES test_versions(id) ON DELETE RESTRICT,
  question_group_id UUID NOT NULL REFERENCES question_groups(id) ON DELETE RESTRICT,
  part_number SMALLINT NOT NULL CHECK (part_number BETWEEN 1 AND 7),
  question_number INTEGER NOT NULL CHECK (question_number > 0),
  question_text TEXT,
  audio_url TEXT,
  audio_duration_seconds INTEGER CHECK (audio_duration_seconds IS NULL OR audio_duration_seconds >= 0),
  image_url TEXT,
  image_alt VARCHAR(255),
  content_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  display_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_question_number_per_version UNIQUE (test_version_id, question_number)
);

CREATE INDEX idx_questions_group_order ON questions (question_group_id, display_order);

CREATE TRIGGER trg_questions_updated_at
BEFORE UPDATE ON questions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 60. Phương án lựa chọn A/B/C/D (Question Options)
CREATE TABLE question_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
  option_label CHAR(1) NOT NULL
    CHECK (option_label IN ('A', 'B', 'C', 'D')),
  option_text TEXT,
  image_url TEXT,
  audio_url TEXT,
  content_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  display_order SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_question_option_label UNIQUE (question_id, option_label)
);

CREATE TRIGGER trg_question_options_updated_at
BEFORE UPDATE ON question_options
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 61. Đáp án chuẩn & giải thích bảo mật phía Server (Test Question Answer Keys)
CREATE TABLE test_question_answer_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL UNIQUE REFERENCES questions(id) ON DELETE RESTRICT,
  correct_option_id UUID NOT NULL REFERENCES question_options(id) ON DELETE RESTRICT,
  correct_label CHAR(1) NOT NULL
    CHECK (correct_label IN ('A', 'B', 'C', 'D')),
  explanation TEXT NOT NULL DEFAULT '',
  transcript TEXT,
  translation TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_test_question_answer_keys_updated_at
BEFORE UPDATE ON test_question_answer_keys
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 62. Lượt làm bài thi TOEIC của thí sinh (Test Attempts)
CREATE TABLE test_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  student_id UUID REFERENCES student_profiles(id) ON DELETE RESTRICT,
  test_id UUID NOT NULL REFERENCES test_definitions(id) ON DELETE RESTRICT,
  test_version_id UUID NOT NULL REFERENCES test_versions(id) ON DELETE RESTRICT,
  practice_mode VARCHAR(20) NOT NULL DEFAULT 'FULL'
    CHECK (practice_mode IN ('FULL', 'CUSTOM_PARTS')),
  selected_parts SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  selected_duration_minutes INTEGER NOT NULL CHECK (selected_duration_minutes > 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deadline_at TIMESTAMPTZ NOT NULL,
  timer_paused_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (status IN ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED', 'DISCARDED')),
  flagged_question_ids UUID[] NOT NULL DEFAULT '{}',
  audio_states JSONB NOT NULL DEFAULT '{}'::jsonb,
  introduced_parts SMALLINT[] NOT NULL DEFAULT '{}',
  current_part_number SMALLINT NOT NULL DEFAULT 1 CHECK (current_part_number BETWEEN 1 AND 7),
  current_stage VARCHAR(20) NOT NULL DEFAULT 'PART_INTRO'
    CHECK (current_stage IN ('PART_INTRO', 'QUESTIONS')),
  current_question_id UUID REFERENCES questions(id) ON DELETE RESTRICT,
  listening_completed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_test_attempts_user_history ON test_attempts (user_id, status, started_at DESC);
CREATE INDEX idx_test_attempts_student_history ON test_attempts (student_id, status, started_at DESC);

CREATE TRIGGER trg_test_attempts_updated_at
BEFORE UPDATE ON test_attempts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 63. Đáp án chọn từng câu trong lượt thi (Student Answers)
CREATE TABLE student_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES test_attempts(id) ON DELETE RESTRICT,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
  selected_option_id UUID REFERENCES question_options(id) ON DELETE RESTRICT,
  is_flagged BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_student_answer_per_attempt UNIQUE (attempt_id, question_id)
);

CREATE INDEX idx_student_answers_attempt ON student_answers (attempt_id);

CREATE TRIGGER trg_student_answers_updated_at
BEFORE UPDATE ON student_answers
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 64. Kết quả chấm điểm bất biến sau khi nộp bài (Test Results)
CREATE TABLE test_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL UNIQUE REFERENCES test_attempts(id) ON DELETE RESTRICT,
  test_version_id UUID NOT NULL REFERENCES test_versions(id) ON DELETE RESTRICT,
  score_scale_version_id UUID REFERENCES score_scale_versions(id) ON DELETE RESTRICT,
  is_full_test_score_eligible BOOLEAN NOT NULL DEFAULT false,
  actual_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (actual_duration_seconds >= 0),
  total_questions INTEGER NOT NULL CHECK (total_questions >= 0),
  answered_count INTEGER NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
  correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  incorrect_count INTEGER NOT NULL DEFAULT 0 CHECK (incorrect_count >= 0),
  unanswered_count INTEGER NOT NULL DEFAULT 0 CHECK (unanswered_count >= 0),
  accuracy_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
  listening_correct INTEGER NOT NULL DEFAULT 0 CHECK (listening_correct >= 0),
  listening_total INTEGER NOT NULL DEFAULT 0 CHECK (listening_total >= 0),
  reading_correct INTEGER NOT NULL DEFAULT 0 CHECK (reading_correct >= 0),
  reading_total INTEGER NOT NULL DEFAULT 0 CHECK (reading_total >= 0),
  converted_listening_score INTEGER CHECK (converted_listening_score IS NULL OR (converted_listening_score >= 0 AND converted_listening_score <= 495)),
  converted_reading_score INTEGER CHECK (converted_reading_score IS NULL OR (converted_reading_score >= 0 AND converted_reading_score <= 495)),
  converted_total_score INTEGER CHECK (converted_total_score IS NULL OR (converted_total_score >= 0 AND converted_total_score <= 990)),
  part_stats JSONB NOT NULL DEFAULT '[]'::jsonb,
  strong_parts SMALLINT[] NOT NULL DEFAULT '{}',
  improvement_parts SMALLINT[] NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED'
    CHECK (status IN ('SUBMITTED', 'EXPIRED')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_test_results_version ON test_results (test_version_id, submitted_at DESC);

CREATE TRIGGER trg_test_results_updated_at
BEFORE UPDATE ON test_results
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- History amounts and actor names are snapshots at the time of each change.
CREATE TABLE tuition_policy_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id UUID NOT NULL REFERENCES tuition_policies(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  changed_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  changed_by_name VARCHAR(150) NOT NULL,
  note TEXT NOT NULL,
  listed_tuition_vnd BIGINT NOT NULL CHECK (listed_tuition_vnd >= 0),
  net_tuition_vnd BIGINT NOT NULL CHECK (net_tuition_vnd >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (policy_id, version_number)
);

INSERT INTO tuition_policy_history (policy_id, version_number, changed_by_name, note,
  listed_tuition_vnd, net_tuition_vnd, created_at, updated_at)
SELECT id, 1, 'Hệ thống', 'Ghi nhận chính sách hiện có khi bổ sung lịch sử.',
  listed_tuition_vnd, net_tuition_vnd, updated_at, updated_at FROM tuition_policies;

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

ALTER TABLE center_info ADD COLUMN intro TEXT NOT NULL DEFAULT '';
ALTER TABLE job_posts ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  ADD COLUMN application_email VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE student_achievements ADD COLUMN anonymize_name BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN consent_note TEXT NOT NULL DEFAULT '';

CREATE TABLE achievement_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  achievement_id UUID NOT NULL REFERENCES student_achievements(id) ON DELETE RESTRICT,
  granted BOOLEAN NOT NULL,
  reason_note TEXT NOT NULL,
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_consent_events_achievement ON achievement_consent_events(achievement_id,created_at DESC);

INSERT INTO center_info(name,slogan,intro,hotline,hotline_href,email,address,working_hours,social_links,copyright_text)
VALUES ('English Center','Chỉ cần cố gắng - Học là đỗ',
 'English Center đồng hành cùng học viên trên hành trình chinh phục TOEIC với lộ trình rõ ràng, giáo viên tận tâm và môi trường học tập hiệu quả.',
 '0989 688 990','tel:0989688990','tuvan@englishcenter.edu.vn','Số 141, đường Chiến Thắng, Thanh Liệt, Hà Nội',
 '[{"id":"wh-1","label":"Sáng","time":"08:00 – 12:00","note":"Thứ Hai - Thứ Bảy"},{"id":"wh-2","label":"Chiều","time":"13:30 – 17:30","note":"Thứ Hai - Thứ Bảy"},{"id":"wh-3","label":"Tối","time":"18:00 – 21:45","note":"Thứ Hai - Thứ Bảy"}]',
 '{"facebook":"https://www.facebook.com/share/1KGEuqJYcZ/","zalo":"https://zalo.me/0989688990","messenger":"https://m.me/englishcenter.toeic","instagram":"https://instagram.com/englishcenter.toeic","youtube":"https://youtube.com/@englishcenter.toeic","tiktok":"https://tiktok.com/@englishcenter.toeic"}',
 '© 2026 English Center. Chỉ cần cố gắng - Học là đỗ.') ON CONFLICT(singleton_key) DO NOTHING;

CREATE VIEW cms_news AS
SELECT n.id,e.branch_id,e.department_id,n.created_by_user_id AS owner_id,n.updated_at,
  jsonb_build_object('id',n.id,'slug',n.slug,'title',n.title,'excerpt',n.excerpt,'category',n.category,'thumbnail',n.thumbnail_url,
    'blocks',n.content_blocks,'author',n.author_name,'publishedDate',coalesce(n.published_date::text,
      CASE WHEN n.status='PUBLISHED' THEN (n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text ELSE '' END),'updatedAt',n.updated_at,
    'status',CASE WHEN n.status='SCHEDULED' AND n.published_date<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    THEN 'published' ELSE lower(n.status) END) AS data
FROM news_posts n LEFT JOIN employee_profiles e ON e.user_id=n.created_by_user_id WHERE n.is_active AND n.deleted_at IS NULL;

CREATE VIEW cms_jobs AS
SELECT j.id,j.branch_id,e.department_id,j.created_by_user_id AS owner_id,j.updated_at,
  jsonb_build_object('id',j.id,'slug',j.slug,'title',j.title,'position',j.position,'type',CASE j.employment_type
    WHEN 'FULL_TIME' THEN 'Toàn thời gian' WHEN 'PART_TIME' THEN 'Bán thời gian' WHEN 'INTERNSHIP' THEN 'Thực tập' ELSE 'Cộng tác viên' END,
    'quantity',j.quantity,'branchId',coalesce(b.code,''),'branchLabel',j.location_label,'salary',j.salary_label,'deadline',j.deadline,
    'applicationEmail',j.application_email,'image',j.image_url,'excerpt',j.excerpt,'description',j.description,'requirements',j.requirements,
    'benefits',j.benefits,'status',lower(j.status),'updatedAt',j.updated_at) AS data
FROM job_posts j LEFT JOIN employee_profiles e ON e.user_id=j.created_by_user_id LEFT JOIN branches b ON b.id=j.branch_id
WHERE j.is_active AND j.deleted_at IS NULL;

CREATE VIEW cms_achievements AS
SELECT a.id,coalesce(s.branch_id,e.branch_id) AS branch_id,e.department_id,a.created_by_user_id AS owner_id,a.updated_at,
  jsonb_build_object('id',a.id,'slug',a.slug,'studentFullName',a.display_student_name,'anonymizeName',a.anonymize_name,
    'courseId',k.id,'courseName',k.name,'examYear',a.exam_year,'listeningScore',a.listening_score,'readingScore',a.reading_score,
    'totalScore',a.total_score,'certificateImageUrl',coalesce(a.certificate_image_url,''),'shareQuote',a.share_quote,
    'publicConsentGranted',a.public_consent_granted,'consentNote',a.consent_note,'status',lower(a.status),
    'publishedDate',coalesce(a.published_date::text,''),'updatedAt',a.updated_at) AS data
FROM student_achievements a JOIN course_catalogs k ON k.id=a.course_id LEFT JOIN student_profiles s ON s.id=a.student_id
LEFT JOIN employee_profiles e ON e.user_id=a.created_by_user_id WHERE a.is_active AND a.deleted_at IS NULL;

-- Derive both public representations from the same consent gate. Anonymous links and images must not identify the learner.
CREATE VIEW cms_public_achievements AS
SELECT a.id,a.created_at,a.updated_at,jsonb_strip_nulls(jsonb_build_object('id',a.id,
  'slug',CASE WHEN a.anonymize_name THEN 'hoc-vien-'||a.id ELSE a.slug END,'displayStudentName',mask.name,
  'courseId',k.id,'courseName',k.name,'examYear',a.exam_year,'listeningScore',a.listening_score,'readingScore',a.reading_score,
  'totalScore',a.total_score,'certificateImageUrl',CASE WHEN NOT a.anonymize_name THEN nullif(a.certificate_image_url,'') END,
  'shareQuote',CASE WHEN a.anonymize_name THEN regexp_replace(a.share_quote,'***='||a.display_student_name,
    replace(mask.name,chr(92),repeat(chr(92),2)),'gi') ELSE a.share_quote END,
  'publishedDate',coalesce(a.published_date,(a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))) AS data
FROM student_achievements a JOIN course_catalogs k ON k.id=a.course_id
CROSS JOIN LATERAL (SELECT CASE WHEN NOT a.anonymize_name THEN a.display_student_name ELSE
  (SELECT string_agg(CASE WHEN i=1 AND cardinality(words)>1 THEN w ELSE upper(left(w,1))||'.' END,' ' ORDER BY i)
   FROM regexp_split_to_array(trim(a.display_student_name),'[[:space:]]+') words,unnest(words) WITH ORDINALITY parts(w,i)) END AS name) mask
WHERE a.is_active AND a.deleted_at IS NULL AND a.status='PUBLISHED' AND a.public_consent_granted AND a.consent_revoked_at IS NULL
  AND coalesce(a.published_date,(a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

CREATE VIEW cms_public_articles AS
SELECT jsonb_build_object('id',id,'slug',data->>'slug','title',concat(data->>'displayStudentName',' – ',data->>'totalScore',' TOEIC'),
  'thumbnail',coalesce(data->>'certificateImageUrl',''),'shortDescription',data->>'shareQuote',
  'contentBlocks',jsonb_build_array(jsonb_build_object('id','score','type','paragraph','text',
    concat(data->>'courseName',' – Listening ',data->>'listeningScore',', Reading ',data->>'readingScore')),
    jsonb_build_object('id','quote','type','paragraph','text',data->>'shareQuote')),
  'category','student','author','English Center','publishedDate',data->>'publishedDate','status','published',
  'featured',false,'attachments','[]'::jsonb,'createdAt',created_at,'updatedAt',updated_at) AS data
FROM cms_public_achievements
UNION ALL
SELECT jsonb_strip_nulls(jsonb_build_object('id',n.id,'slug',n.slug,'title',n.title,'thumbnail',n.thumbnail_url,'shortDescription',n.excerpt,
  'contentBlocks',coalesce((SELECT jsonb_agg(CASE WHEN block->>'type'='link' THEN
    jsonb_build_object('id',block->>'id','type','paragraph','text',concat(block->>'label',' – ',block->>'href')) ELSE block END ORDER BY ord)
    FROM jsonb_array_elements(n.content_blocks) WITH ORDINALITY AS v(block,ord)),'[]'::jsonb),
  'category',n.category,'subCategoryTag',n.sub_category_tag,'author',n.author_name,'publishedDate',coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  'status','published','featured',n.is_featured,'attachments',n.attachments,'createdAt',n.created_at,'updatedAt',n.updated_at))
FROM news_posts n JOIN cms_news p ON p.id=n.id WHERE p.data->>'status'='published' AND n.category IN ('listening-reading','exam-review')
AND coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

-- Learning material metadata and the shared article catalog.
ALTER TABLE learning_materials
  ADD COLUMN public_category VARCHAR(32) NOT NULL DEFAULT 'internal-only'
    CHECK (public_category IN ('internal-only','listening-reading','exam-review')),
  ADD COLUMN target_ref_label TEXT NOT NULL DEFAULT '',
  ADD COLUMN media_metadata JSONB,
  ADD COLUMN published_at TIMESTAMPTZ;
ALTER TABLE learning_materials DROP CONSTRAINT learning_materials_status_check,
  ADD CONSTRAINT learning_materials_status_check CHECK (status IN ('DRAFT','PUBLISHED','HIDDEN','ARCHIVED'));

-- Older rows have only a file URL and format. The editor assigns a website category explicitly.
CREATE VIEW learning_material_records AS
SELECT m.id,m.created_by_user_id AS owner_id,e.department_id,e.branch_id AS author_branch_id,
  coalesce(c.branch_id,e.branch_id) AS branch_id,m.updated_at,
  jsonb_build_object('id',m.id,'code',m.code,'slug',m.slug,'title',m.title,'description',m.description,
    'publicCategory',m.public_category,'format',CASE WHEN m.file_type IN ('AUDIO','IMAGE','VIDEO')
      THEN initcap(m.file_type) ELSE m.file_type END,
    'accessScope',CASE WHEN m.access_scope='PUBLIC' THEN 'public_web' ELSE lower(m.access_scope) END,
    'targetRefLabel',m.target_ref_label,'status',lower(m.status),'updatedAt',m.updated_at,
    'media',CASE WHEN m.media_metadata IS NOT NULL THEN m.media_metadata || jsonb_build_object('url',m.file_url)
      WHEN m.file_url<>'' THEN jsonb_build_object('id',m.id,'fileName',m.title,'kind',CASE m.file_type
        WHEN 'IMAGE' THEN 'image' WHEN 'AUDIO' THEN 'audio' ELSE 'document' END,
        'mimeType','application/octet-stream','url',m.file_url,'status',CASE WHEN m.file_url ~* '^(https?://|/[^/])'
        AND m.file_url !~ '[[:space:][:cntrl:]]' AND strpos(m.file_url,chr(92))=0 THEN 'ready' ELSE 'failed' END) END)
  || jsonb_strip_nulls(jsonb_build_object('courseId',CASE WHEN m.access_scope='BY_COURSE' THEN m.course_id END,
    'classId',CASE WHEN m.access_scope='BY_CLASS' THEN m.class_id END)) AS data
FROM learning_materials m LEFT JOIN employee_profiles e ON e.user_id=m.created_by_user_id
LEFT JOIN classes c ON c.id=m.class_id AND m.access_scope='BY_CLASS'
WHERE m.is_active AND m.deleted_at IS NULL AND m.file_type NOT IN ('ZIP','ARTICLE') AND m.access_scope<>'BY_GROUP';

CREATE VIEW catalog_public_articles AS
SELECT data FROM cms_public_articles
UNION ALL
SELECT jsonb_build_object('id',m.id,'slug',m.slug,'title',m.title,
  'thumbnail',coalesce(m.thumbnail_url,CASE WHEN m.file_type='IMAGE' THEN m.file_url ELSE '' END),
  'shortDescription',m.description,'contentBlocks',jsonb_build_array(jsonb_build_object(
    'id','description','type','paragraph','text',m.description)),
  'category',m.public_category,'author','English Center','status','published','featured',false,
  'publishedDate',(coalesce(m.published_at,m.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
  'attachments',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id',r.data#>>'{media,id}',
    'name',r.data#>>'{media,fileName}','url',m.file_url,'fileType',r.data->>'format','fileSize',m.file_size_label))),
  'createdAt',m.created_at,'updatedAt',m.updated_at)
FROM learning_materials m JOIN learning_material_records r ON r.id=m.id
WHERE m.status='PUBLISHED' AND m.access_scope='PUBLIC' AND m.public_category IN ('listening-reading','exam-review')
  AND r.data#>>'{media,status}'='ready' AND m.file_url ~* '^(https?://[^/[:space:]]+|/[^/])'
  AND m.file_url !~ '[[:space:][:cntrl:]]' AND strpos(m.file_url,chr(92))=0;

-- The public detail URL has one slug across sources, including news scheduled to appear later.
CREATE VIEW catalog_reserved_slugs AS
SELECT 'news_posts' AS source,id,slug FROM news_posts WHERE is_active AND deleted_at IS NULL
  AND status IN ('PUBLISHED','SCHEDULED') AND category IN ('listening-reading','exam-review')
UNION ALL
SELECT 'student_achievements',id,CASE WHEN anonymize_name THEN 'hoc-vien-'||id ELSE slug END FROM student_achievements
WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED' AND public_consent_granted AND consent_revoked_at IS NULL
UNION ALL
SELECT 'learning_materials',id,slug FROM learning_materials WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED'
  AND access_scope='PUBLIC' AND public_category IN ('listening-reading','exam-review');

CREATE FUNCTION check_catalog_article_slug() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE article_slug TEXT;
BEGIN
  SELECT slug INTO article_slug FROM catalog_reserved_slugs WHERE source=TG_TABLE_NAME AND id=NEW.id;
  IF article_slug IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(article_slug,13));
    IF EXISTS (SELECT 1 FROM catalog_reserved_slugs WHERE slug=article_slug AND (source<>TG_TABLE_NAME OR id<>NEW.id)) THEN
      RAISE EXCEPTION 'Public article slug already in use' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_material_article_slug AFTER INSERT OR UPDATE ON learning_materials
FOR EACH ROW EXECUTE FUNCTION check_catalog_article_slug();
CREATE TRIGGER trg_news_article_slug AFTER INSERT OR UPDATE OF slug,status,category,is_active,deleted_at ON news_posts
FOR EACH ROW EXECUTE FUNCTION check_catalog_article_slug();
CREATE TRIGGER trg_achievement_article_slug AFTER INSERT OR UPDATE OF slug,status,anonymize_name,public_consent_granted,consent_revoked_at,is_active,deleted_at ON student_achievements
FOR EACH ROW EXECUTE FUNCTION check_catalog_article_slug();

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

CREATE TABLE consultation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  details JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_consultation_requests_created ON consultation_requests (created_at DESC, id);

INSERT INTO departments (code, name) VALUES ('dept-board', 'Ban Giám đốc & Quản trị')
ON CONFLICT (code) DO NOTHING;

ALTER TABLE classes DROP COLUMN teacher_id;
ALTER TABLE schedule_sessions DROP COLUMN teacher_id;
ALTER TABLE employee_profiles DROP COLUMN verified_toeic_score, DROP COLUMN specializations,
  ADD CONSTRAINT employee_profiles_admin_profile CHECK (profile_type = 'EMPLOYEE');

-- Each catalog has its own sequence. Old links and imported identifiers remain valid.
CREATE FUNCTION assign_catalog_identifiers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code_column text := TG_ARGV[0];
  prefix text := TG_ARGV[1];
  title_column text := TG_ARGV[2];
  counter regclass := format('%I.%I', TG_TABLE_SCHEMA, TG_TABLE_NAME || '_number')::regclass;
  fields jsonb := to_jsonb(NEW);
  previous jsonb;
  changes jsonb := '{}';
  allocated text;
  slug_base text;
  candidate text;
  in_use boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN previous := to_jsonb(OLD); END IF;
  IF code_column <> '' AND nullif(fields->>code_column,'') IS NULL THEN
    allocated := nullif(previous->>code_column,'');
    IF allocated IS NULL THEN
      LOOP
        allocated := prefix || '-' || nextval(counter)::text;
        EXECUTE format('SELECT EXISTS(SELECT FROM %I.%I WHERE %I = $1)', TG_TABLE_SCHEMA, TG_TABLE_NAME, code_column)
          INTO in_use USING allocated;
        EXIT WHEN NOT in_use;
      END LOOP;
    END IF;
    changes := changes || jsonb_build_object(code_column,allocated);
  END IF;
  IF title_column <> '' AND nullif(fields->>'slug','') IS NULL THEN
    candidate := nullif(previous->>'slug','');
    IF candidate IS NULL THEN
      slug_base := trim(both '-' FROM regexp_replace(lower(translate(
        regexp_replace(normalize(fields->>title_column,NFD),'[̀-ͯ]','','g'),'Đđ','dd')),
        '[^a-z0-9]+','-','g'));
      LOOP
        allocated := coalesce(allocated, prefix || '-' || nextval(counter)::text);
        candidate := concat_ws('-', nullif(rtrim(left(slug_base,110),'-'),''), lower(allocated));
        EXECUTE format('SELECT EXISTS(SELECT FROM %I.%I WHERE slug = $1)', TG_TABLE_SCHEMA,TG_TABLE_NAME)
          INTO in_use USING candidate;
        IF NOT in_use AND TG_TABLE_NAME IN ('news_posts','learning_materials','student_achievements') THEN
          SELECT EXISTS (SELECT FROM catalog_reserved_slugs WHERE slug=candidate) INTO in_use;
        END IF;
        EXIT WHEN NOT in_use;
        allocated := NULL;
      END LOOP;
    END IF;
    changes := changes || jsonb_build_object('slug',candidate);
  END IF;
  IF TG_TABLE_NAME = 'test_definitions' AND TG_OP = 'INSERT' AND jsonb_typeof(fields->'authoring_draft') = 'object' THEN
    changes := changes || jsonb_build_object('authoring_draft',(fields->'authoring_draft') || changes);
  END IF;
  NEW := jsonb_populate_record(NEW,changes);
  RETURN NEW;
END;
$$;

CREATE SEQUENCE course_catalogs_number;
CREATE TRIGGER course_catalogs_identifiers BEFORE INSERT OR UPDATE OF code, slug ON course_catalogs
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','KH','name');

CREATE SEQUENCE classes_number;
CREATE TRIGGER classes_identifiers BEFORE INSERT OR UPDATE OF class_code ON classes
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('class_code','LOP','');

CREATE SEQUENCE tuition_policies_number;
CREATE TRIGGER tuition_policies_identifiers BEFORE INSERT OR UPDATE OF policy_code ON tuition_policies
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('policy_code','HP','');

CREATE SEQUENCE branches_number;
CREATE TRIGGER branches_identifiers BEFORE INSERT OR UPDATE OF code ON branches
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','cs','');

CREATE SEQUENCE score_scale_versions_number;
CREATE TRIGGER score_scale_versions_identifiers BEFORE INSERT OR UPDATE OF version_code ON score_scale_versions
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('version_code','TD','');

CREATE SEQUENCE toeic_conversion_versions_number;
CREATE TRIGGER toeic_conversion_versions_identifiers BEFORE INSERT OR UPDATE OF version_code ON toeic_conversion_versions
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('version_code','QD','');

CREATE SEQUENCE toeic_milestones_number;
CREATE TRIGGER toeic_milestones_identifiers BEFORE INSERT OR UPDATE OF code ON toeic_milestones
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','MOC','');

CREATE SEQUENCE learning_materials_number;
CREATE TRIGGER learning_materials_identifiers BEFORE INSERT OR UPDATE OF code, slug ON learning_materials
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','TL','title');

CREATE SEQUENCE test_definitions_number;
CREATE TRIGGER test_definitions_identifiers BEFORE INSERT OR UPDATE OF code, slug ON test_definitions
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','DE','title');

CREATE SEQUENCE study_zone_exercises_number;
CREATE TRIGGER study_zone_exercises_identifiers BEFORE INSERT OR UPDATE OF code, slug ON study_zone_exercises
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','BT','title');

CREATE SEQUENCE study_zone_topics_number;
CREATE TRIGGER study_zone_topics_identifiers BEFORE INSERT OR UPDATE OF slug ON study_zone_topics
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','CD','title');

CREATE SEQUENCE news_posts_number;
CREATE TRIGGER news_posts_identifiers BEFORE INSERT OR UPDATE OF slug ON news_posts
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','TIN','title');

CREATE SEQUENCE job_posts_number;
CREATE TRIGGER job_posts_identifiers BEFORE INSERT OR UPDATE OF slug ON job_posts
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','TDUNG','title');

CREATE SEQUENCE student_achievements_number;
CREATE TRIGGER student_achievements_identifiers BEFORE INSERT OR UPDATE OF slug ON student_achievements
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','VD','display_student_name');

CREATE FUNCTION directory_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(lower(regexp_replace(normalize(value, NFD), '[̀-ͯ]', '', 'g')), 'đ', 'd')
$$;

CREATE INDEX idx_user_accounts_student_directory ON user_accounts (created_at DESC, id)
  WHERE account_type='STUDENT' AND deleted_at IS NULL;

INSERT INTO permissions (code, module) VALUES ('student_accounts.view', 'student_accounts')
ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.code='ADMIN' AND p.code='student_accounts.view'
ON CONFLICT (role_id, permission_id) DO NOTHING;

CREATE OR REPLACE FUNCTION directory_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(lower(regexp_replace(normalize(value, NFD), '[̀-ͯ]', '', 'g')), 'Đđ', 'dd')
$$;

-- Starter outcomes used by the course catalog. Existing center configurations take precedence.
INSERT INTO toeic_milestones (label, min_score, target_score, skill_category, display_order)
SELECT score::text || '+ TOEIC', score, 990, 'LISTENING_READING', position
FROM (VALUES (350, 1), (450, 2), (700, 3)) AS defaults(score, position)
WHERE NOT EXISTS (SELECT 1 FROM toeic_milestones)
ORDER BY position;

-- Restore the three sections of the original Foundation page for the existing local catalog.
-- Only repair the incomplete form submission; leave subsequently authored sections alone.
WITH original AS (
  SELECT $content${
  "heading": "GIỚI THIỆU KHÓA HỌC",
  "paragraphs": [
    "TOEIC Foundation là khóa học được thiết kế dành riêng cho người mất gốc tiếng Anh lâu năm, không thể nghe audio các âm cơ bản, các từ vựng đơn lẻ và đọc hiểu từ vựng tiếng Anh ở mức độ tối thiểu."
  ],
  "bullets": [
    {
      "id": "intro-1",
      "lead": "Bản chất của học mọi ngôn ngữ đều bắt nguồn từ nghe trước (âm thanh)",
      "text": "chứ không phải học đọc trước, như vậy người học sẽ học nhanh hơn và yêu ngôn ngữ này hơn là áp dụng học từ đọc trước, điều đó làm cho người học sẽ đạt mục tiêu đúng dự định và không bị bỏ dở giữa chừng."
    },
    {
      "id": "intro-2",
      "lead": "Học từ căn bản sẽ làm cho người học không áp lực",
      "text": "và xây dựng được nền tảng thật chắc cho hành trình dài hơn sau này, giống như xây dựng một ngôi nhà, nhà càng cao thì móng phải càng sâu và chắc."
    }
  ],
  "images": [
    {
      "src": "/courses/foundation-introduction.webp",
      "alt": "Học viên lớp Foundation TOEIC tại trung tâm",
      "caption": "Môi trường học tập thân thiện, bám sát tiến độ từng học viên"
    }
  ]
}$content$::jsonb AS intro,
         $content${
  "heading": "LỢI ÍCH CỦA HỌC VIÊN",
  "image": "/courses/foundation-benefits.webp",
  "imageAlt": "Không khí giờ học thực tế tại lớp Foundation TOEIC",
  "items": [
    {
      "id": "ben-1",
      "title": "Ngữ âm",
      "description": "Chuẩn hóa phát âm, biết cách tra phiên âm, tự tin đọc rõ ràng bất kỳ từ vựng TOEIC nào dựa trên phiên âm của nó."
    },
    {
      "id": "ben-2",
      "title": "Từ vựng",
      "description": "Xây dựng nền tảng từ vựng với 300 từ, giúp người học hoàn toàn có thể nghe, nhắc lại và dịch nghĩa ngay lập tức."
    },
    {
      "id": "ben-3",
      "title": "Nghe hiểu",
      "description": "Nghe hiểu 50% các câu đơn độ dài 3–5 từ trong TOEIC và trong đời sống."
    },
    {
      "id": "ben-4",
      "title": "Thói quen học tập",
      "description": "Rèn luyện thói quen học tập tập trung và bền bỉ với 3 giờ học mỗi ngày."
    }
  ]
}$content$::jsonb AS benefits,
         $content${
  "heading": "ĐẦU RA KỲ VỌNG CỦA KHÓA",
  "items": [
    "Nghe hiểu sâu thành thạo câu đơn",
    "Nắm được 5 bước luyện nghe hiểu chuyên sâu",
    "Hiểu và phản xạ nhanh câu đơn dài trong Part 2",
    "Nghe hiểu 50% đoạn hội thoại tiếng Anh thương mại ngắn",
    "Đạt tối thiểu 60/100 câu nghe của đề thi TOEIC thật"
  ],
  "media": {
    "thumbnailUrl": "/courses/foundation-outcomes.webp",
    "videoUrl": "https://www.youtube.com/embed/ysz5S6PUM-U",
    "title": "Chia sẻ kinh nghiệm học tập & lộ trình Foundation TOEIC"
  }
}$content$::jsonb AS outcomes
)
UPDATE course_catalogs AS course
SET introduction = original.intro,
    benefits = original.benefits,
    expected_outcomes = original.outcomes
FROM original
WHERE course.slug = 'foundation-toeic-xay-nen-kh-1' AND course.code = 'KH-1'
  AND course.deleted_at IS NULL
  AND (course.introduction IS NULL OR (
    course.introduction->'paragraphs' = original.intro->'paragraphs'
    AND coalesce(course.introduction->'bullets', '[]') = '[]'
    AND coalesce(course.introduction->'images', '[]') = '[]'
    AND coalesce(course.introduction->>'heading', course.name) IN (course.name, original.intro->>'heading', '')
  ))
  AND (course.benefits IS NULL OR (
    coalesce(course.benefits->'items', '[]') = '[]' AND coalesce(course.benefits->>'image', '') = ''
    AND (coalesce(course.benefits->>'heading', '') IN ('', original.benefits->>'heading')
      OR replace(course.benefits->>'heading','–','-') = (
        SELECT string_agg(replace((item->>'title') || ': ' || (item->>'description'), '–', '-'), ' ' ORDER BY n)
        FROM jsonb_array_elements(original.benefits->'items') WITH ORDINALITY AS list(item,n)
      ))
  ))
  AND course.expected_outcomes IS NULL;
