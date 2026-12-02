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
