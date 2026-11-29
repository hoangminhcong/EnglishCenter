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
