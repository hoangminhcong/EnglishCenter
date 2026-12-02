-- =============================================================================
-- LIVE DATABASE SCHEMA (Single Source of Truth)
-- Đồng bộ 100% với: src/db/migrations/001..007
-- Tổng cộng: 65 bảng nghiệp vụ & kiểm toán phủ kín toàn hệ thống English Center
-- =============================================================================

-- =============================================================================
-- Migration 001: Core Infrastructure, Auth, RBAC, Branches & Course Catalog
-- =============================================================================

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
    CHECK (code IN ('ADMIN', 'SALES', 'ACCOUNTANT', 'ACADEMIC', 'TEACHER', 'STUDENT')),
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
CREATE TABLE student_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES user_accounts(id) ON DELETE RESTRICT,
  student_code VARCHAR(50) NOT NULL UNIQUE,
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
  source_registration_id UUID,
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

-- =============================================================================
-- Migration 003: Sales CRM, Consultations & Course Registrations
-- =============================================================================

-- 22. Khách hàng tiềm năng (Leads)
CREATE TABLE leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  email VARCHAR(255),
  facebook_url TEXT,
  school_or_work VARCHAR(255),
  learning_need TEXT NOT NULL DEFAULT '',
  current_level_note TEXT,
  target_goal_note TEXT,
  preferred_contact_time VARCHAR(120),
  interested_course_ids UUID[] NOT NULL DEFAULT '{}',
  preferred_branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  interested_class_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  source VARCHAR(40) NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('WEBSITE_CONSULTATION', 'SCHEDULE_MODAL', 'COURSE_PAGE', 'MANUAL')),
  consent_summary TEXT NOT NULL DEFAULT '',
  assigned_sale_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  status VARCHAR(30) NOT NULL DEFAULT 'NEW'
    CHECK (status IN (
      'NEW',
      'CONTACTING',
      'CONSULTING',
      'FOLLOW_UP',
      'INTERESTED',
      'NOT_INTERESTED',
      'LOST',
      'REGISTERED'
    )),
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_leads_sale_status ON leads (assigned_sale_id, status, created_at DESC);
CREATE INDEX idx_leads_phone ON leads (phone);
CREATE INDEX idx_leads_email ON leads (email) WHERE email IS NOT NULL;

CREATE TRIGGER trg_leads_updated_at
BEFORE UPDATE ON leads
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 23. Nhật ký tư vấn bất biến (Consultations)
CREATE TABLE consultations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  sale_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  consulted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  channel VARCHAR(30) NOT NULL
    CHECK (channel IN ('PHONE', 'IN_PERSON', 'MESSAGE', 'OTHER')),
  summary TEXT NOT NULL,
  identified_need TEXT NOT NULL DEFAULT '',
  advised_course_id UUID REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  advised_class_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  outcome TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_consultations_lead_time ON consultations (lead_id, consulted_at DESC);

CREATE TRIGGER trg_consultations_updated_at
BEFORE UPDATE ON consultations
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 24. Lịch hẹn liên hệ lại (Follow Ups)
CREATE TABLE follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  assigned_sale_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  due_at TIMESTAMPTZ NOT NULL,
  note TEXT NOT NULL,
  completed_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED'
    CHECK (status IN ('SCHEDULED', 'COMPLETED', 'MISSED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_follow_ups_sale_due ON follow_ups (assigned_sale_id, status, due_at);
CREATE INDEX idx_follow_ups_lead ON follow_ups (lead_id, due_at DESC);

CREATE TRIGGER trg_follow_ups_updated_at
BEFORE UPDATE ON follow_ups
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 25. Lịch sử chuyển trạng thái Lead (Lead Status History)
CREATE TABLE lead_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  from_status VARCHAR(30),
  to_status VARCHAR(30) NOT NULL
    CHECK (to_status IN (
      'NEW',
      'CONTACTING',
      'CONSULTING',
      'FOLLOW_UP',
      'INTERESTED',
      'NOT_INTERESTED',
      'LOST',
      'REGISTERED'
    )),
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_lead_status_history_lead ON lead_status_history (lead_id, changed_at DESC);

CREATE TRIGGER trg_lead_status_history_updated_at
BEFORE UPDATE ON lead_status_history
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 26. Hồ sơ đăng ký khóa học (Course Registrations)
CREATE TABLE course_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_code VARCHAR(64) NOT NULL UNIQUE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  student_id UUID REFERENCES student_profiles(id) ON DELETE RESTRICT,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  sale_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  tuition_policy_id UUID REFERENCES tuition_policies(id) ON DELETE RESTRICT,
  score_goal JSONB NOT NULL DEFAULT '{}'::jsonb,
  commitment JSONB NOT NULL DEFAULT '{}'::jsonb,
  estimated_tuition JSONB NOT NULL DEFAULT '{}'::jsonb,
  reviewer_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  reviewer_note TEXT,
  submitted_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  status VARCHAR(30) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN (
      'DRAFT',
      'SUBMITTED',
      'REVIEWING',
      'NEED_ADDITIONAL_INFO',
      'APPROVED',
      'REJECTED',
      'CANCELLED',
      'CONVERTED'
    )),
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_course_registrations_sale_status ON course_registrations (sale_id, status, created_at DESC);
CREATE INDEX idx_course_registrations_class_status ON course_registrations (class_id, status);
CREATE INDEX idx_course_registrations_lead ON course_registrations (lead_id);

CREATE TRIGGER trg_course_registrations_updated_at
BEFORE UPDATE ON course_registrations
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE student_profiles
  ADD CONSTRAINT fk_student_profiles_source_registration
  FOREIGN KEY (source_registration_id) REFERENCES course_registrations(id) ON DELETE RESTRICT;

-- 27. Bản chụp bất biến lúc tạo/nộp hồ sơ đăng ký (Registration Snapshots)
CREATE TABLE registration_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL UNIQUE REFERENCES course_registrations(id) ON DELETE RESTRICT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  course_code VARCHAR(64) NOT NULL,
  course_name VARCHAR(200) NOT NULL,
  target_outcome_label VARCHAR(150) NOT NULL,
  branch_name VARCHAR(200) NOT NULL,
  class_code VARCHAR(64) NOT NULL,
  class_name VARCHAR(200) NOT NULL,
  class_schedule_summary VARCHAR(255) NOT NULL,
  class_start_date DATE NOT NULL,
  listed_tuition_vnd BIGINT NOT NULL CHECK (listed_tuition_vnd >= 0),
  policy_code VARCHAR(64),
  discount_program_name VARCHAR(200),
  discount_amount_vnd BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount_vnd >= 0),
  net_estimated_tuition_vnd BIGINT NOT NULL CHECK (net_estimated_tuition_vnd >= 0),
  scale_version_code VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_registration_snapshots_updated_at
BEFORE UPDATE ON registration_snapshots
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 28. Lịch sử xét duyệt hồ sơ đăng ký (Registration Status History)
CREATE TABLE registration_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL REFERENCES course_registrations(id) ON DELETE RESTRICT,
  from_status VARCHAR(30),
  to_status VARCHAR(30) NOT NULL
    CHECK (to_status IN (
      'DRAFT',
      'SUBMITTED',
      'REVIEWING',
      'NEED_ADDITIONAL_INFO',
      'APPROVED',
      'REJECTED',
      'CANCELLED',
      'CONVERTED'
    )),
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_registration_status_history_reg ON registration_status_history (registration_id, changed_at DESC);

CREATE TRIGGER trg_registration_status_history_updated_at
BEFORE UPDATE ON registration_status_history
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- Migration 004: Academic Operations, Tuition Accounting & Classroom Teaching
-- =============================================================================

-- 29. Ghi danh chính thức vào lớp (Enrollments)
CREATE TABLE enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_code VARCHAR(64) NOT NULL UNIQUE,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  source_registration_id UUID REFERENCES course_registrations(id) ON DELETE RESTRICT,
  tuition_policy_id_snapshot UUID REFERENCES tuition_policies(id) ON DELETE RESTRICT,
  tuition_policy_code_snapshot VARCHAR(64),
  listed_tuition_snapshot_vnd BIGINT NOT NULL DEFAULT 0 CHECK (listed_tuition_snapshot_vnd >= 0),
  discount_snapshot_vnd BIGINT NOT NULL DEFAULT 0 CHECK (discount_snapshot_vnd >= 0),
  agreed_tuition_vnd BIGINT NOT NULL DEFAULT 0 CHECK (agreed_tuition_vnd >= 0),
  billing_exemption_reason VARCHAR(30)
    CHECK (billing_exemption_reason IS NULL OR billing_exemption_reason IN ('TRANSFER', 'RETAKE', 'RETURN_FROM_HOLD')),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'HOLD', 'TRANSFERRED', 'COMPLETED', 'DROPPED')),
  note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_enrollments_student_status ON enrollments (student_id, status);
CREATE INDEX idx_enrollments_class_status ON enrollments (class_id, status);

CREATE TRIGGER trg_enrollments_updated_at
BEFORE UPDATE ON enrollments
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 30. Lịch sử chuyển lớp học vụ (Class Transfer History)
CREATE TABLE class_transfer_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  enrollment_id UUID REFERENCES enrollments(id) ON DELETE RESTRICT,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  from_class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  to_class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  transferred_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  transferred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_class_transfer_history_student ON class_transfer_history (student_id, transferred_at DESC);

CREATE TRIGGER trg_class_transfer_history_updated_at
BEFORE UPDATE ON class_transfer_history
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 31. Nhật ký liên hệ xếp lớp của Giáo vụ (Placement Contact Logs)
CREATE TABLE placement_contact_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES student_profiles(id) ON DELETE RESTRICT,
  registration_id UUID REFERENCES course_registrations(id) ON DELETE RESTRICT,
  contact_name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  contacted_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  contacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  result_summary TEXT NOT NULL,
  next_follow_up_date DATE,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_placement_contact_target CHECK (student_id IS NOT NULL OR registration_id IS NOT NULL)
);

CREATE INDEX idx_placement_contact_logs_student ON placement_contact_logs (student_id, contacted_at DESC);
CREATE INDEX idx_placement_contact_logs_reg ON placement_contact_logs (registration_id, contacted_at DESC);

CREATE TRIGGER trg_placement_contact_logs_updated_at
BEFORE UPDATE ON placement_contact_logs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 32. Đơn yêu cầu học vụ & hỗ trợ học viên (Student Academic Requests)
CREATE TABLE student_academic_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code VARCHAR(64) NOT NULL UNIQUE,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  enrollment_id UUID REFERENCES enrollments(id) ON DELETE RESTRICT,
  current_course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  current_class_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  target_class_id UUID REFERENCES classes(id) ON DELETE RESTRICT,
  request_type VARCHAR(20) NOT NULL
    CHECK (request_type IN ('HOLD', 'RESUME', 'TRANSFER', 'RETAKE', 'SUPPORT')),
  reason TEXT NOT NULL,
  detail_note TEXT NOT NULL DEFAULT '',
  effective_date DATE NOT NULL,
  hold_until_date DATE,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  resolution_note TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'REVIEWING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_student_academic_requests_status ON student_academic_requests (status, submitted_at DESC);
CREATE INDEX idx_student_academic_requests_student ON student_academic_requests (student_id, submitted_at DESC);

CREATE TRIGGER trg_student_academic_requests_updated_at
BEFORE UPDATE ON student_academic_requests
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 33. Khoản phải thu học phí (Receivables)
CREATE TABLE receivables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receivable_code VARCHAR(64) NOT NULL UNIQUE,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT,
  course_id UUID NOT NULL REFERENCES course_catalogs(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  tuition_policy_id UUID REFERENCES tuition_policies(id) ON DELETE RESTRICT,
  tuition_policy_code VARCHAR(64),
  listed_tuition_vnd BIGINT NOT NULL CHECK (listed_tuition_vnd >= 0),
  discount_amount_vnd BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount_vnd >= 0),
  discount_reason TEXT,
  total_receivable_vnd BIGINT NOT NULL CHECK (total_receivable_vnd >= 0),
  paid_confirmed_vnd BIGINT NOT NULL DEFAULT 0 CHECK (paid_confirmed_vnd >= 0),
  due_date DATE NOT NULL,
  status VARCHAR(25) NOT NULL DEFAULT 'UNPAID'
    CHECK (status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED')),
  cancel_reason TEXT,
  note TEXT,
  created_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_receivables_student_status ON receivables (student_id, status);
CREATE INDEX idx_receivables_branch_due ON receivables (branch_id, status, due_date);

CREATE TRIGGER trg_receivables_updated_at
BEFORE UPDATE ON receivables
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 34. Giao dịch thu tiền từng đợt (Payment Transactions)
CREATE TABLE payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_code VARCHAR(64) NOT NULL UNIQUE,
  receivable_id UUID NOT NULL REFERENCES receivables(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
  payment_method VARCHAR(25) NOT NULL
    CHECK (payment_method IN ('CASH', 'BANK_TRANSFER')),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payer_name VARCHAR(150) NOT NULL,
  recorded_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  bank_transfer_meta JSONB,
  status VARCHAR(30) NOT NULL DEFAULT 'CONFIRMED'
    CHECK (status IN ('CONFIRMED', 'PENDING_VERIFICATION', 'VOIDED')),
  void_reason TEXT,
  voided_at TIMESTAMPTZ,
  voided_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payment_transactions_receivable ON payment_transactions (receivable_id, status, paid_at DESC);
CREATE INDEX idx_payment_transactions_student ON payment_transactions (student_id, paid_at DESC);

CREATE TRIGGER trg_payment_transactions_updated_at
BEFORE UPDATE ON payment_transactions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 35. Nhật ký kiểm toán giao dịch thu tiền (Transaction Audit Logs)
CREATE TABLE transaction_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  action VARCHAR(25) NOT NULL
    CHECK (action IN ('CREATED', 'CONFIRMED', 'VOIDED', 'NOTE_UPDATED')),
  detail TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_transaction_audit_logs_tx ON transaction_audit_logs (transaction_id, occurred_at DESC);

CREATE TRIGGER trg_transaction_audit_logs_updated_at
BEFORE UPDATE ON transaction_audit_logs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 36. Phiếu thu học phí chính thức (Payment Receipts)
CREATE TABLE payment_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number VARCHAR(64) NOT NULL UNIQUE,
  transaction_id UUID NOT NULL UNIQUE REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  receivable_id UUID NOT NULL REFERENCES receivables(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  payer_name VARCHAR(150) NOT NULL,
  cashier_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
  payment_method VARCHAR(25) NOT NULL
    CHECK (payment_method IN ('CASH', 'BANK_TRANSFER')),
  reason_content TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status VARCHAR(20) NOT NULL DEFAULT 'ISSUED'
    CHECK (status IN ('ISSUED', 'VOIDED')),
  void_reason TEXT,
  voided_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payment_receipts_receivable ON payment_receipts (receivable_id, issued_at DESC);
CREATE INDEX idx_payment_receipts_student ON payment_receipts (student_id, issued_at DESC);

CREATE TRIGGER trg_payment_receipts_updated_at
BEFORE UPDATE ON payment_receipts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 37. Hồ sơ hoàn phí (Refund Records)
CREATE TABLE refund_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_code VARCHAR(64) NOT NULL UNIQUE,
  receivable_id UUID NOT NULL REFERENCES receivables(id) ON DELETE RESTRICT,
  original_transaction_id UUID NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
  payment_method VARCHAR(25) NOT NULL
    CHECK (payment_method IN ('CASH', 'BANK_TRANSFER')),
  reason TEXT NOT NULL,
  status VARCHAR(25) NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED')),
  requested_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_refund_records_receivable_status ON refund_records (receivable_id, status);

CREATE TRIGGER trg_refund_records_updated_at
BEFORE UPDATE ON refund_records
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

-- 39. Kế hoạch giảng dạy chi tiết từng buổi (Teaching Session Plans)
CREATE TABLE teaching_session_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL UNIQUE REFERENCES schedule_sessions(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  teacher_id UUID NOT NULL REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  topic_title VARCHAR(255) NOT NULL,
  lc_content TEXT NOT NULL DEFAULT '',
  rc_content TEXT NOT NULL DEFAULT '',
  learning_objectives TEXT NOT NULL DEFAULT '',
  material_links JSONB NOT NULL DEFAULT '[]'::jsonb,
  homework_brief TEXT,
  teacher_note TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'PLANNED'
    CHECK (status IN ('PLANNED', 'IN_PROGRESS', 'COMPLETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_teaching_session_plans_updated_at
BEFORE UPDATE ON teaching_session_plans
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 40. Điểm danh học viên theo buổi (Attendance Records)
CREATE TABLE attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES schedule_sessions(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'UNMARKED'
    CHECK (status IN ('UNMARKED', 'PRESENT', 'LATE', 'EXCUSED', 'UNEXCUSED')),
  note TEXT,
  recorded_by_teacher_id UUID REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_attendance_session_student UNIQUE (session_id, student_id)
);

CREATE INDEX idx_attendance_records_class_student ON attendance_records (class_id, student_id);

CREATE TRIGGER trg_attendance_records_updated_at
BEFORE UPDATE ON attendance_records
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 41. Nhật ký chỉnh sửa điểm danh (Attendance Audit Logs)
CREATE TABLE attendance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES attendance_records(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES schedule_sessions(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  previous_status VARCHAR(20) NOT NULL,
  next_status VARCHAR(20) NOT NULL,
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  reason TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_attendance_audit_logs_class ON attendance_audit_logs (class_id, changed_at DESC);

CREATE TRIGGER trg_attendance_audit_logs_updated_at
BEFORE UPDATE ON attendance_audit_logs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 42. Bài tập về nhà & Demo Test giao theo lớp (Class Assignments)
CREATE TABLE class_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES schedule_sessions(id) ON DELETE RESTRICT,
  title VARCHAR(255) NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  attachment_url TEXT,
  assigned_date DATE NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  submission_format VARCHAR(25) NOT NULL
    CHECK (submission_format IN ('DRIVE_LINK', 'LC_RC_SHEET', 'FILE_URL')),
  max_score INTEGER NOT NULL DEFAULT 100 CHECK (max_score > 0),
  is_demo_test BOOLEAN NOT NULL DEFAULT false,
  part_max_questions JSONB,
  target_scope VARCHAR(30) NOT NULL DEFAULT 'WHOLE_CLASS'
    CHECK (target_scope IN ('WHOLE_CLASS', 'GROUP', 'INDIVIDUAL_STUDENTS')),
  target_group_label VARCHAR(100),
  target_student_ids UUID[] NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'CLOSED')),
  closed_at TIMESTAMPTZ,
  created_by_teacher_id UUID NOT NULL REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_class_assignments_class_due ON class_assignments (class_id, due_at DESC);

CREATE TRIGGER trg_class_assignments_updated_at
BEFORE UPDATE ON class_assignments
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 43. Bài nộp BTVN của học viên (Assignment Submissions)
CREATE TABLE assignment_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES class_assignments(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  status VARCHAR(30) NOT NULL DEFAULT 'NOT_SUBMITTED'
    CHECK (status IN (
      'NOT_SUBMITTED',
      'SUBMITTED',
      'LATE_SUBMITTED',
      'GRADING',
      'GRADED',
      'RETURNED_FOR_REVISION'
    )),
  submission_url TEXT,
  student_answer_note TEXT,
  lc_correct INTEGER CHECK (lc_correct IS NULL OR lc_correct >= 0),
  rc_correct INTEGER CHECK (rc_correct IS NULL OR rc_correct >= 0),
  demo_scores JSONB,
  evaluation_outcome VARCHAR(20)
    CHECK (evaluation_outcome IS NULL OR evaluation_outcome IN ('PASSED', 'FAILED')),
  submitted_at TIMESTAMPTZ,
  score NUMERIC(6, 2),
  teacher_feedback TEXT,
  graded_by_teacher_id UUID REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  graded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_assignment_submission_student UNIQUE (assignment_id, student_id)
);

CREATE INDEX idx_assignment_submissions_student ON assignment_submissions (student_id, submitted_at DESC);

CREATE TRIGGER trg_assignment_submissions_updated_at
BEFORE UPDATE ON assignment_submissions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 44. Điểm kiểm tra chính thức trên lớp: Mid-test / Final-test (Official Exam Grades)
CREATE TABLE official_exam_grades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  enrollment_id UUID REFERENCES enrollments(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  category VARCHAR(20) NOT NULL
    CHECK (category IN ('HOMEWORK', 'QUIZ', 'REGULAR', 'MID', 'FINAL', 'TOEIC_MOCK')),
  assessment_title VARCHAR(200) NOT NULL,
  exam_date DATE NOT NULL,
  max_listening_score INTEGER NOT NULL DEFAULT 495 CHECK (max_listening_score >= 0),
  max_reading_score INTEGER NOT NULL DEFAULT 495 CHECK (max_reading_score >= 0),
  max_total_score INTEGER NOT NULL DEFAULT 990 CHECK (max_total_score >= 0),
  listening_score INTEGER CHECK (listening_score IS NULL OR listening_score >= 0),
  reading_score INTEGER CHECK (reading_score IS NULL OR reading_score >= 0),
  total_score INTEGER CHECK (total_score IS NULL OR total_score >= 0),
  part_breakdown JSONB,
  teacher_comment TEXT,
  updated_by_teacher_id UUID NOT NULL REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_official_exam_grades_class_student ON official_exam_grades (class_id, student_id, exam_date DESC);

CREATE TRIGGER trg_official_exam_grades_updated_at
BEFORE UPDATE ON official_exam_grades
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 45. Nhật ký chỉnh sửa bảng điểm lớp (Grade Audit Logs)
CREATE TABLE grade_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grade_id UUID NOT NULL REFERENCES official_exam_grades(id) ON DELETE RESTRICT,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  previous_total INTEGER,
  next_total INTEGER,
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  note TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_grade_audit_logs_class ON grade_audit_logs (class_id, changed_at DESC);

CREATE TRIGGER trg_grade_audit_logs_updated_at
BEFORE UPDATE ON grade_audit_logs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 46. Đề xuất đăng ký / điều chỉnh lịch giảng dạy (Teaching Schedule Requests)
CREATE TABLE teaching_schedule_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code VARCHAR(64) NOT NULL UNIQUE,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  teacher_id UUID NOT NULL REFERENCES employee_profiles(id) ON DELETE RESTRICT,
  study_days VARCHAR(100) NOT NULL,
  start_time VARCHAR(10) NOT NULL,
  end_time VARCHAR(10) NOT NULL,
  start_date DATE NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status VARCHAR(25) NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_teaching_schedule_requests_teacher ON teaching_schedule_requests (teacher_id, status);

CREATE TRIGGER trg_teaching_schedule_requests_updated_at
BEFORE UPDATE ON teaching_schedule_requests
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- Migration 005: Learning Materials, Study Zone & TOEIC Online Exam Engine
-- =============================================================================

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

-- Keep the original public inquiry alongside its normalized CRM fields.
ALTER TABLE leads ADD COLUMN intake_details JSONB;

CREATE FUNCTION crm_phone(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT regexp_replace(regexp_replace(value, '[[:space:]().-]', '', 'g'), '^[+]?84([0-9]{9})$', '0\1')
$$;
CREATE INDEX idx_leads_normalized_phone ON leads (crm_phone(phone)) WHERE is_active AND deleted_at IS NULL;
CREATE INDEX idx_leads_normalized_email ON leads (lower(trim(email))) WHERE is_active AND deleted_at IS NULL;

CREATE FUNCTION crm_status(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT replace(initcap(replace(value, '_', ' ')), ' ', '')
$$;

CREATE SEQUENCE sales_registration_number;
SELECT setval('sales_registration_number', COALESCE(MAX(substring(registration_code from '^REG-[0-9]{4}-([0-9]+)$')::bigint), 0) + 1, false)
FROM course_registrations;

CREATE VIEW sales_lead_records AS
SELECT l.id, l.assigned_sale_id AS owner_id, e.department_id, l.preferred_branch_id AS branch_id,
  l.updated_at, l.phone, l.email, jsonb_strip_nulls(jsonb_build_object(
    'id',l.id,'fullName',l.full_name,'phone',l.phone,'email',l.email,'facebookUrl',l.facebook_url,
    'schoolOrWork',l.school_or_work,'learningNeed',l.learning_need,'currentLevelNote',l.current_level_note,
    'targetGoalNote',l.target_goal_note,'preferredContactTime',l.preferred_contact_time,'interestedCourseIds',l.interested_course_ids,
    'preferredBranchId',b.code,'interestedClassId',l.interested_class_id,'source',lower(replace(l.source,'_','-')),
    'consentSummary',l.consent_summary,'assignedSaleId',COALESCE(l.assigned_sale_id::text,''),'status',crm_status(l.status),
    'createdAt',l.created_at,'updatedAt',l.updated_at)) AS data
FROM leads l LEFT JOIN branches b ON b.id=l.preferred_branch_id LEFT JOIN employee_profiles e ON e.user_id=l.assigned_sale_id
WHERE l.is_active AND l.deleted_at IS NULL;

CREATE VIEW sales_registration_records AS
SELECT r.id,r.lead_id,r.sale_id AS owner_id,e.department_id,r.branch_id,r.updated_at,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'leadId',r.lead_id,'registrationCode',r.registration_code,
    'courseId',r.course_id,'branchId',b.code,'classId',r.class_id,'saleId',r.sale_id,'scoreGoal',r.score_goal,
    'commitment',r.commitment,'estimatedTuition',r.estimated_tuition,'status',crm_status(r.status),'reviewerNote',r.reviewer_note,
    'createdAt',r.created_at,'updatedAt',r.updated_at,'submittedAt',r.submitted_at,
    'snapshot',jsonb_build_object('capturedAt',s.captured_at,'courseCode',s.course_code,'courseName',s.course_name,
      'targetOutcomeLabel',s.target_outcome_label,'branchName',s.branch_name,'classCode',s.class_code,'className',s.class_name,
      'classScheduleSummary',s.class_schedule_summary,'classStartDate',s.class_start_date,'listedTuitionVnd',s.listed_tuition_vnd,
      'policyCode',s.policy_code,'discountProgramName',s.discount_program_name,'discountAmountVnd',s.discount_amount_vnd,
      'netEstimatedTuitionVnd',s.net_estimated_tuition_vnd,'scaleVersionCode',s.scale_version_code))) AS data
FROM course_registrations r JOIN branches b ON b.id=r.branch_id LEFT JOIN employee_profiles e ON e.user_id=r.sale_id
LEFT JOIN registration_snapshots s ON s.registration_id=r.id WHERE r.is_active AND r.deleted_at IS NULL;

-- Academic HTTP codes use a shared sequence for portal and staff-created students.
CREATE SEQUENCE academic_student_number;
SELECT setval('academic_student_number', coalesce(max(substring(student_code from '^HV-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false)
FROM student_profiles;
CREATE SEQUENCE academic_enrollment_number;
SELECT setval('academic_enrollment_number', coalesce(max(substring(enrollment_code from '^ENR-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false)
FROM enrollments;

CREATE FUNCTION academic_code(prefix text, seq regclass, width integer) RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT prefix || '-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY') || '-' ||
    lpad(n,greatest(width,length(n)),'0') FROM (SELECT nextval(seq)::text AS n) seq_value
$$;
ALTER TABLE student_profiles ALTER COLUMN student_code SET DEFAULT academic_code('HV','academic_student_number',6);
ALTER TABLE enrollments ALTER COLUMN enrollment_code SET DEFAULT academic_code('ENR','academic_enrollment_number',4);
ALTER TABLE student_profiles
  ADD COLUMN created_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT,
  ADD COLUMN status_changed_by_user_id UUID REFERENCES user_accounts(id) ON DELETE RESTRICT;
CREATE INDEX idx_academic_student_phone ON student_profiles(crm_phone(phone)) WHERE is_active AND deleted_at IS NULL;
CREATE INDEX idx_academic_student_email ON student_profiles(lower(trim(email))) WHERE is_active AND deleted_at IS NULL;

CREATE VIEW academic_student_records AS
SELECT s.id,s.branch_id,s.created_by_user_id AS owner_id,e.department_id,
  jsonb_strip_nulls(jsonb_build_object(
    'id',s.id,'userAccountId',s.user_id,'studentCode',s.student_code,'fullName',s.full_name,'phone',s.phone,
    'email',s.email,'dateOfBirth',s.date_of_birth,'schoolOrWork',s.school_or_work,'branchId',b.code,'branchName',b.name,
    'currentCourseId',s.current_course_id,'currentCourseName',k.name,'currentClassId',s.current_class_id,'currentClassCode',c.class_code,
    'entryScore',jsonb_build_object('lc',s.entry_lc_score,'rc',s.entry_rc_score,'total',s.entry_total_score),
    'goalScore',jsonb_build_object('lc',s.goal_lc_score,'rc',s.goal_rc_score,'total',s.goal_total_score),
    'commitmentSummary',s.commitment_summary,'learningStatus',lower(s.status),'expectedStartMonth',s.expected_start_month,
    'sourceRegistrationId',s.source_registration_id,'note',s.note,'createdAt',s.created_at,'updatedAt',s.updated_at)) AS data
FROM student_profiles s JOIN branches b ON b.id=s.branch_id LEFT JOIN course_catalogs k ON k.id=s.current_course_id
LEFT JOIN classes c ON c.id=s.current_class_id LEFT JOIN employee_profiles e ON e.user_id=s.created_by_user_id
WHERE s.is_active AND s.deleted_at IS NULL;

ALTER TABLE enrollments ADD COLUMN previous_enrollment_id UUID REFERENCES enrollments(id) ON DELETE RESTRICT;

-- Accounting identifiers and immutable document fields for new transactions.
CREATE SEQUENCE receivables_number;
SELECT setval('receivables_number', coalesce(max(substring(receivable_code from '^RCV-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM receivables;
ALTER TABLE receivables ALTER COLUMN receivable_code SET DEFAULT academic_code('RCV','receivables_number',4);
CREATE SEQUENCE payment_transactions_number;
SELECT setval('payment_transactions_number', coalesce(max(substring(transaction_code from '^GD-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM payment_transactions;
ALTER TABLE payment_transactions ALTER COLUMN transaction_code SET DEFAULT academic_code('GD','payment_transactions_number',4);
CREATE SEQUENCE payment_receipts_number;
SELECT setval('payment_receipts_number', coalesce(max(substring(receipt_number from '^PT-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM payment_receipts;
ALTER TABLE payment_receipts ALTER COLUMN receipt_number SET DEFAULT academic_code('PT','payment_receipts_number',4);
CREATE SEQUENCE refund_records_number;
SELECT setval('refund_records_number', coalesce(max(substring(refund_code from '^RF-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM refund_records;
ALTER TABLE refund_records ALTER COLUMN refund_code SET DEFAULT academic_code('RF','refund_records_number',4);

ALTER TABLE payment_transactions ADD COLUMN context_snapshot JSONB, ADD COLUMN request_key VARCHAR(128), ADD COLUMN request_hash TEXT;
ALTER TABLE refund_records ADD COLUMN request_key VARCHAR(128), ADD COLUMN request_hash TEXT;
ALTER TABLE payment_receipts ADD COLUMN names_snapshot JSONB;
CREATE UNIQUE INDEX uq_payment_request ON payment_transactions(recorded_by_user_id,request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX uq_refund_request ON refund_records(requested_by_user_id,request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX uq_live_bank_reference ON payment_transactions(upper(trim(bank_transfer_meta->>'referenceCode')))
  WHERE is_active AND payment_method='BANK_TRANSFER' AND status<>'VOIDED' AND nullif(trim(bank_transfer_meta->>'referenceCode'),'') IS NOT NULL;
CREATE UNIQUE INDEX uq_live_enrollment_bill ON receivables(enrollment_id) WHERE is_active AND deleted_at IS NULL AND status<>'CANCELLED';
CREATE INDEX idx_refunds_original_transaction ON refund_records(original_transaction_id,status);
CREATE INDEX idx_enrollments_previous ON enrollments(previous_enrollment_id) WHERE previous_enrollment_id IS NOT NULL;

-- The original enrollment supplies the fee. A transfer before billing supplies its current class.
CREATE VIEW finance_unbilled AS
WITH RECURSIVE chain AS (
  SELECT id AS origin,id,student_id,course_id FROM enrollments
  WHERE previous_enrollment_id IS NULL AND billing_exemption_reason IS NULL AND agreed_tuition_vnd>0 AND is_active AND deleted_at IS NULL
  UNION
  SELECT p.origin,e.id,e.student_id,e.course_id FROM enrollments e JOIN chain p ON p.id=e.previous_enrollment_id
  WHERE e.student_id=p.student_id AND e.course_id=p.course_id AND e.is_active AND e.deleted_at IS NULL
    AND (e.billing_exemption_reason IS NULL OR e.billing_exemption_reason='TRANSFER')
)
SELECT DISTINCT ON (p.origin) p.origin AS id,e.branch_id,s.created_by_user_id AS owner_id,emp.department_id,
  jsonb_strip_nulls(jsonb_build_object('enrollmentId',p.origin,'enrollmentCode',o.enrollment_code,'studentId',s.id,
    'studentCode',s.student_code,'studentName',s.full_name,'studentPhone',s.phone,'courseId',k.id,'courseName',k.name,
    'classId',c.id,'classCode',c.class_code,'branchId',b.code,'branchName',b.name,'agreedTuitionVnd',o.agreed_tuition_vnd,
    'listedTuitionVnd',coalesce(nullif(o.listed_tuition_snapshot_vnd,0),o.agreed_tuition_vnd+o.discount_snapshot_vnd),
    'suggestedDiscountVnd',o.discount_snapshot_vnd,'suggestedPolicyId',o.tuition_policy_id_snapshot,
    'suggestedPolicyCode',o.tuition_policy_code_snapshot)) AS data
FROM chain p JOIN enrollments o ON o.id=p.origin JOIN enrollments e ON e.id=p.id
JOIN student_profiles s ON s.id=e.student_id JOIN course_catalogs k ON k.id=e.course_id
JOIN classes c ON c.id=e.class_id JOIN branches b ON b.id=e.branch_id LEFT JOIN employee_profiles emp ON emp.user_id=s.created_by_user_id
WHERE e.status IN ('ACTIVE','HOLD','COMPLETED') AND s.is_active AND s.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM chain x JOIN receivables r ON r.enrollment_id=x.id
    WHERE x.origin=p.origin AND r.is_active AND r.deleted_at IS NULL AND r.status<>'CANCELLED')
ORDER BY p.origin,e.enrolled_at DESC,e.id;

CREATE VIEW finance_bill_context AS
SELECT r.id,r.student_id,r.created_by_user_id AS owner_id,emp.department_id,r.branch_id,
  jsonb_build_object('receivableId',r.id,'receivableCode',r.receivable_code,'studentId',s.id,'studentCode',s.student_code,
    'studentName',s.full_name,'courseId',k.id,'courseName',k.name,'classId',c.id,'classCode',c.class_code,
    'branchId',b.code,'branchName',b.name) AS context,
  s.phone,coalesce(emp.full_name,u.username) AS creator
FROM receivables r JOIN student_profiles s ON s.id=r.student_id JOIN course_catalogs k ON k.id=r.course_id
JOIN classes c ON c.id=r.class_id JOIN branches b ON b.id=r.branch_id JOIN user_accounts u ON u.id=r.created_by_user_id
LEFT JOIN employee_profiles emp ON emp.user_id=u.id WHERE r.is_active AND r.deleted_at IS NULL;

CREATE VIEW finance_bills AS
SELECT b.id,b.student_id,b.owner_id,b.department_id,b.branch_id,r.created_at,
  (b.context-'receivableId') || jsonb_strip_nulls(jsonb_build_object('id',r.id,'studentPhone',b.phone,'enrollmentId',r.enrollment_id,
    'listedTuitionVnd',r.listed_tuition_vnd,'discountAmountVnd',r.discount_amount_vnd,'discountReason',r.discount_reason,
    'tuitionPolicyId',r.tuition_policy_id,'tuitionPolicyCode',r.tuition_policy_code,'totalReceivableVnd',r.total_receivable_vnd,
    'dueDate',r.due_date,'isCancelled',r.status='CANCELLED','cancelReason',r.cancel_reason,'note',r.note,
    'createdByUserId',b.owner_id,'createdByName',b.creator,'createdAt',r.created_at,'updatedAt',r.updated_at,
    'paidConfirmedVnd',p.paid,'pendingVerificationVnd',t.pending,'refundedCompletedVnd',f.refunded,
    'remainingVnd',CASE WHEN r.status='CANCELLED' THEN 0 ELSE greatest(0,r.total_receivable_vnd-p.paid) END,
    'netCollectedVnd',p.paid-f.refunded,'transactionsCount',t.count)) AS data
FROM finance_bill_context b JOIN receivables r ON r.id=b.id
CROSS JOIN LATERAL (SELECT count(*) AS count,coalesce(sum(amount_vnd) FILTER (WHERE status='CONFIRMED'),0) AS confirmed,
  coalesce(sum(amount_vnd) FILTER (WHERE status='PENDING_VERIFICATION'),0) AS pending FROM payment_transactions
  WHERE receivable_id=b.id AND is_active) t
CROSS JOIN LATERAL (SELECT greatest(r.paid_confirmed_vnd,t.confirmed) AS paid) p
CROSS JOIN LATERAL (SELECT coalesce(sum(amount_vnd),0) AS refunded FROM refund_records WHERE receivable_id=b.id AND status='COMPLETED') f;

CREATE VIEW finance_transactions AS
SELECT t.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,t.paid_at AS sort_at,
  coalesce(t.context_snapshot,b.context) || jsonb_strip_nulls(jsonb_build_object('id',t.id,'transactionCode',t.transaction_code,
    'amountVnd',t.amount_vnd,'paymentMethod',lower(t.payment_method),'paidAt',t.paid_at,'payerName',t.payer_name,
    'recordedByUserId',u.id,'recordedByName',coalesce(t.context_snapshot->>'recordedByName',emp.full_name,u.username),
    'status',crm_status(t.status),'bankTransferMeta',t.bank_transfer_meta,'voidReason',t.void_reason,'voidedAt',t.voided_at,
    'voidedByName',coalesce(v.full_name,vu.username),'note',t.note,'receiptId',p.id,'receiptNumber',p.receipt_number,'createdAt',t.created_at)) AS data
FROM payment_transactions t JOIN finance_bill_context b ON b.id=t.receivable_id JOIN user_accounts u ON u.id=t.recorded_by_user_id
LEFT JOIN employee_profiles emp ON emp.user_id=u.id LEFT JOIN user_accounts vu ON vu.id=t.voided_by_user_id
LEFT JOIN employee_profiles v ON v.user_id=vu.id LEFT JOIN payment_receipts p ON p.transaction_id=t.id WHERE t.is_active;

CREATE VIEW finance_receipts AS
SELECT p.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,p.issued_at AS sort_at,
  jsonb_strip_nulls(jsonb_build_object('id',p.id,'receiptNumber',p.receipt_number,'transactionId',t.id,'transactionCode',t.transaction_code,
    'receivableId',b.id,'receivableCode',b.context->>'receivableCode','studentId',p.student_id,'studentCode',b.context->>'studentCode',
    'studentName',b.context->>'studentName','payerName',p.payer_name,'cashierUserId',u.id,'cashierName',coalesce(emp.full_name,u.username),
    'amountVnd',p.amount_vnd,'paymentMethod',lower(p.payment_method),'reasonContent',p.reason_content,'issuedAt',p.issued_at,
    'isVoided',p.status='VOIDED','voidReason',p.void_reason,'voidedAt',p.voided_at,'note',p.note)) || coalesce(p.names_snapshot,'{}'::jsonb) AS data
FROM payment_receipts p JOIN payment_transactions t ON t.id=p.transaction_id JOIN finance_bill_context b ON b.id=p.receivable_id
JOIN user_accounts u ON u.id=p.cashier_user_id LEFT JOIN employee_profiles emp ON emp.user_id=u.id;

CREATE VIEW finance_refunds AS
SELECT f.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,f.requested_at AS sort_at,
  (coalesce(t.context_snapshot,b.context)-'recordedByName') || jsonb_strip_nulls(jsonb_build_object('id',f.id,'refundCode',f.refund_code,
    'originalTransactionId',t.id,'originalTransactionCode',t.transaction_code,'amountVnd',f.amount_vnd,'paymentMethod',lower(f.payment_method),
    'reason',f.reason,'status',crm_status(f.status),'requestedByUserId',u.id,'requestedByName',coalesce(e.full_name,u.username),
    'requestedAt',f.requested_at,'reviewedByUserId',v.id,'reviewedByName',coalesce(emp.full_name,v.username),
    'reviewedAt',f.reviewed_at,'reviewNote',f.review_note,'completedAt',f.completed_at)) AS data
FROM refund_records f JOIN payment_transactions t ON t.id=f.original_transaction_id JOIN finance_bill_context b ON b.id=f.receivable_id
JOIN user_accounts u ON u.id=f.requested_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
LEFT JOIN user_accounts v ON v.id=f.reviewed_by_user_id LEFT JOIN employee_profiles emp ON emp.user_id=v.id;

CREATE VIEW finance_audits AS
SELECT l.id,b.id AS bill_id,b.owner_id,b.department_id,b.branch_id,l.occurred_at AS sort_at,
  jsonb_build_object('id',l.id,'transactionId',t.id,'action',lower(l.action),'actorUserId',u.id,'actorName',coalesce(e.full_name,u.username),
    'occurredAt',l.occurred_at,'detail',l.detail) AS data
FROM transaction_audit_logs l JOIN payment_transactions t ON t.id=l.transaction_id JOIN finance_bill_context b ON b.id=t.receivable_id
JOIN user_accounts u ON u.id=l.actor_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id;

-- Freeze the names and class available at upgrade for documents that predate snapshots.
UPDATE payment_transactions t
SET context_snapshot=b.context||jsonb_build_object('recordedByName',coalesce(e.full_name,u.username))
FROM finance_bill_context b,user_accounts u LEFT JOIN employee_profiles e ON e.user_id=u.id
WHERE b.id=t.receivable_id AND u.id=t.recorded_by_user_id AND t.context_snapshot IS NULL;

UPDATE payment_receipts p
SET names_snapshot=jsonb_build_object('studentName',s.full_name,'studentCode',s.student_code,'cashierName',coalesce(e.full_name,u.username))
FROM student_profiles s,user_accounts u LEFT JOIN employee_profiles e ON e.user_id=u.id
WHERE s.id=p.student_id AND u.id=p.cashier_user_id AND p.names_snapshot IS NULL;

CREATE SEQUENCE academic_request_number;
SELECT setval('academic_request_number',coalesce(max(substring(request_code from '^REQ-ACA-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM student_academic_requests;
ALTER TABLE student_academic_requests ALTER COLUMN request_code SET DEFAULT academic_code('REQ-ACA','academic_request_number',4);
ALTER TABLE student_academic_requests ADD COLUMN contact TEXT;
CREATE SEQUENCE teaching_request_number;
SELECT setval('teaching_request_number',coalesce(max(substring(request_code from '^TRQ-[0-9]{4}-([0-9]{1,12})$')::bigint),0)+1,false) FROM teaching_schedule_requests;
ALTER TABLE teaching_schedule_requests ALTER COLUMN request_code SET DEFAULT academic_code('TRQ','teaching_request_number',4);
CREATE INDEX idx_teaching_request_class ON teaching_schedule_requests(class_id,status);

CREATE VIEW academic_request_records AS
SELECT r.id,s.branch_id,s.owner_id,s.department_id,r.submitted_at,r.contact,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'requestCode',r.request_code,'studentId',s.id,'studentCode',s.data->>'studentCode',
    'studentName',s.data->>'fullName','studentPhone',s.data->>'phone','enrollmentId',r.enrollment_id,
    'currentCourseId',k.id,'currentCourseName',k.name,'currentClassId',c.id,'currentClassCode',c.class_code,
    'targetClassId',t.id,'targetClassCode',t.class_code,'requestType',lower(r.request_type),'reason',r.reason,
    'detailNote',r.detail_note,'effectiveDate',r.effective_date,'holdUntilDate',r.hold_until_date,'status',crm_status(r.status),
    'submittedAt',r.submitted_at,'reviewedByUserId',u.id,'reviewedByName',coalesce(e.full_name,u.username),
    'reviewedAt',r.reviewed_at,'resolutionNote',r.resolution_note)) AS data
FROM student_academic_requests r JOIN academic_student_records s ON s.id=r.student_id JOIN course_catalogs k ON k.id=r.current_course_id
LEFT JOIN classes c ON c.id=r.current_class_id LEFT JOIN classes t ON t.id=r.target_class_id
LEFT JOIN user_accounts u ON u.id=r.reviewed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
WHERE r.request_type<>'SUPPORT';

CREATE VIEW teaching_request_records AS
SELECT r.id,r.class_id,c.branch_id,t.user_id AS owner_id,t.department_id,r.requested_at,
  jsonb_strip_nulls(jsonb_build_object('id',r.id,'requestCode',r.request_code,'classId',c.id,'classCode',c.class_code,
    'className',c.class_name,'courseId',k.id,'courseName',k.name,'branchId',b.code,'branchName',b.name,
    'teacherId',t.user_id,'teacherCode',t.employee_code,'teacherName',t.full_name,'studyDays',r.study_days,
    'startTime',r.start_time,'endTime',r.end_time,'startDate',r.start_date,'note',r.note,'status',crm_status(r.status),
    'requestedAt',r.requested_at,'reviewedByName',coalesce(e.full_name,u.username),'reviewedAt',r.reviewed_at,
    'reviewNote',r.review_note)) AS data
FROM teaching_schedule_requests r JOIN classes c ON c.id=r.class_id JOIN course_catalogs k ON k.id=c.course_id
JOIN branches b ON b.id=c.branch_id JOIN employee_profiles t ON t.id=r.teacher_id
LEFT JOIN user_accounts u ON u.id=r.reviewed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id;

ALTER TABLE class_assignments ADD COLUMN close_reason TEXT;
CREATE TABLE submission_grade_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES assignment_submissions(id) ON DELETE RESTRICT,
  previous_score NUMERIC(6,2),
  next_score NUMERIC(6,2),
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_submission_grade_audits_submission ON submission_grade_audits(submission_id);
CREATE INDEX idx_assignment_submissions_class_status ON assignment_submissions(class_id,status);

CREATE VIEW teaching_sessions AS
SELECT s.id,s.class_id AS "classId",c.class_code AS "classCode",k.id AS "courseId",k.name AS "courseName",
  b.name AS "branchName",coalesce(t.user_id::text,'') AS "teacherId",coalesce(t.full_name,'Chưa phân công') AS "teacherName",
  s.session_number AS "sessionNumber",s.week_index AS "weekIndex",s.session_date::text AS "sessionDate",
  s.start_time AS "startTime",s.end_time AS "endTime",coalesce(s.room_label,'') AS "roomLabel",
  lower(s.activity_type) AS "activityType",s.official_title AS "officialTitle"
FROM schedule_sessions s JOIN classes c ON c.id=s.class_id JOIN course_catalogs k ON k.id=c.course_id
JOIN branches b ON b.id=c.branch_id LEFT JOIN employee_profiles t ON t.id=coalesce(s.teacher_id,c.teacher_id)
WHERE s.status<>'CANCELLED';

CREATE VIEW teaching_plans AS
SELECT p.id,p.session_id AS "sessionId",p.class_id AS "classId",e.user_id AS "teacherId",p.topic_title AS "topicTitle",
  p.lc_content AS "lcContent",p.rc_content AS "rcContent",p.learning_objectives AS "learningObjectives",
  p.material_links AS "materialLinks",p.homework_brief AS "homeworkBrief",p.teacher_note AS "teacherNote",
  lower(p.status) AS "completionStatus",p.updated_at AS "updatedAt"
FROM teaching_session_plans p JOIN employee_profiles e ON e.id=p.teacher_id;

CREATE VIEW teaching_assignments AS
SELECT a.id,a.code,a.class_id AS "classId",c.class_code AS "classCode",a.session_id AS "sessionId",s.session_number AS "sessionNumber",
  a.title,a.instructions,a.attachment_url AS "attachmentUrl",a.assigned_date::text AS "assignedDate",a.due_at AS "dueAt",
  lower(a.submission_format) AS "submissionFormat",a.max_score AS "maxScore",a.is_demo_test AS "isDemoTest",
  a.part_max_questions AS "partMaxQuestions",lower(a.target_scope) AS "targetScope",a.target_group_label AS "targetGroupLabel",
  a.target_student_ids AS "targetStudentIds",lower(a.status) AS status,a.closed_at AS "closedAt",t.user_id AS "createdByTeacherId",
  t.full_name AS "createdByTeacherName",a.created_at AS "createdAt"
FROM class_assignments a JOIN classes c ON c.id=a.class_id JOIN schedule_sessions s ON s.id=a.session_id AND s.class_id=a.class_id
JOIN employee_profiles t ON t.id=a.created_by_teacher_id;

CREATE VIEW teaching_submissions AS
SELECT s.id,s.assignment_id AS "assignmentId",s.class_id AS "classId",p.id AS "studentId",p.student_code AS "studentCode",
  p.full_name AS "studentName",crm_status(s.status) AS status,s.submission_url AS "submissionUrl",s.student_answer_note AS "studentAnswerNote",
  s.lc_correct AS "lcCorrect",s.rc_correct AS "rcCorrect",s.demo_scores AS "demoScores",lower(s.evaluation_outcome) AS "evaluationOutcome",
  s.submitted_at AS "submittedAt",s.score,s.teacher_feedback AS "teacherFeedback",t.user_id AS "gradedByTeacherId",
  t.full_name AS "gradedByTeacherName",s.graded_at AS "gradedAt"
FROM assignment_submissions s JOIN class_assignments a ON a.id=s.assignment_id AND a.class_id=s.class_id
JOIN student_profiles p ON p.id=s.student_id LEFT JOIN employee_profiles t ON t.id=s.graded_by_teacher_id;

CREATE VIEW teaching_grades AS
SELECT g.id,g.class_id AS "classId",c.class_code AS "classCode",p.id AS "studentId",p.student_code AS "studentCode",p.full_name AS "studentName",
  lower(g.category) AS category,g.assessment_title AS "assessmentTitle",g.exam_date::text AS "examDate",
  g.max_listening_score AS "maxListeningScore",g.max_reading_score AS "maxReadingScore",g.max_total_score AS "maxTotalScore",
  g.listening_score AS "listeningScore",g.reading_score AS "readingScore",g.total_score AS "totalScore",
  g.part_breakdown AS "partBreakdown",g.teacher_comment AS "teacherComment",e.user_id AS "updatedByTeacherId",
  e.full_name AS "updatedByTeacherName",g.updated_at AS "updatedAt"
FROM official_exam_grades g JOIN classes c ON c.id=g.class_id JOIN student_profiles p ON p.id=g.student_id
JOIN employee_profiles e ON e.id=g.updated_by_teacher_id;

CREATE VIEW teaching_grade_history AS
SELECT l.id,l.grade_id AS "gradeId",l.class_id AS "classId",p.full_name AS "studentName",g.assessment_title AS "assessmentTitle",
  l.previous_total AS "previousTotal",l.next_total AS "nextTotal",coalesce(e.full_name,u.username) AS "changedByName",
  l.changed_at AS "changedAt",l.note FROM grade_audit_logs l JOIN official_exam_grades g ON g.id=l.grade_id
JOIN student_profiles p ON p.id=l.student_id JOIN user_accounts u ON u.id=l.changed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id
UNION ALL
SELECT l.id,s.id,s.class_id,p.full_name,concat('[',a.code,'] ',a.title),l.previous_score,l.next_score,coalesce(e.full_name,u.username),
  l.created_at,l.note FROM submission_grade_audits l JOIN assignment_submissions s ON s.id=l.submission_id
JOIN class_assignments a ON a.id=s.assignment_id JOIN student_profiles p ON p.id=s.student_id
JOIN user_accounts u ON u.id=l.changed_by_user_id LEFT JOIN employee_profiles e ON e.user_id=u.id;

CREATE VIEW student_submission_results AS
SELECT s.id,s."studentId" AS student_id,
  jsonb_strip_nulls(jsonb_build_object('assignmentId',s."assignmentId",'studentId',s."studentId",
    'status',CASE WHEN s.status='NotSubmitted' THEN 'todo' WHEN s.status='ReturnedForRevision' THEN 'failed'
      WHEN s.status='Graded' THEN coalesce(s."evaluationOutcome",'passed') ELSE 'submitted' END,
    'driveLink',s."submissionUrl",'studentAnswerNote',s."studentAnswerNote",
    'partScores',CASE WHEN s."lcCorrect" IS NOT NULL AND s."rcCorrect" IS NOT NULL
      THEN jsonb_build_object('lc',s."lcCorrect",'rc',s."rcCorrect") END,
    'demoScores',CASE WHEN s."demoScores" IS NOT NULL THEN jsonb_build_object('lc',s."demoScores"->'lcScore',
      'rc',s."demoScores"->'rcScore','total',s."demoScores"->'totalScore') END,
    'isConfirmedByTeacher',s."demoScores"->'isConfirmedByTeacher','teacherFeedback',s."teacherFeedback",
    'teacherComment',s."teacherFeedback",'gradedByTeacherName',s."gradedByTeacherName",'gradedAt',s."gradedAt",
    'submittedAt',s."submittedAt")) || jsonb_build_object('score',s.score) AS data
FROM teaching_submissions s;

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

ALTER TABLE course_catalogs
  ADD COLUMN min_entry_score INTEGER CHECK (min_entry_score BETWEEN 0 AND 990),
  ADD COLUMN passing_score INTEGER CHECK (passing_score BETWEEN 0 AND 990);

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

-- Include editorial student stories in the public article catalog.
CREATE OR REPLACE VIEW cms_public_articles AS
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
  'category',n.category,'thumbnailOnly',CASE WHEN n.category='student' THEN true END,'subCategoryTag',n.sub_category_tag,'author',n.author_name,'publishedDate',coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  'status','published','featured',n.is_featured,'attachments',n.attachments,'createdAt',n.created_at,'updatedAt',n.updated_at))
FROM news_posts n JOIN cms_news p ON p.id=n.id WHERE p.data->>'status'='published' AND n.category IN ('listening-reading','exam-review','student')
AND coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

CREATE OR REPLACE VIEW catalog_reserved_slugs AS
SELECT 'news_posts' AS source,id,slug FROM news_posts WHERE is_active AND deleted_at IS NULL
  AND status IN ('PUBLISHED','SCHEDULED') AND category IN ('listening-reading','exam-review','student')
UNION ALL
SELECT 'student_achievements',id,CASE WHEN anonymize_name THEN 'hoc-vien-'||id ELSE slug END FROM student_achievements
WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED' AND public_consent_granted AND consent_revoked_at IS NULL
UNION ALL
SELECT 'learning_materials',id,slug FROM learning_materials WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED'
  AND access_scope='PUBLIC' AND public_category IN ('listening-reading','exam-review');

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
