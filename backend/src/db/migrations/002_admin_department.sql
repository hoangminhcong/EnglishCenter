INSERT INTO departments (code, name) VALUES ('dept-board', 'Ban Giám đốc & Quản trị')
ON CONFLICT (code) DO NOTHING;
