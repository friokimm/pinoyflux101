-- Pinoyflux Local SQLite Schema (Migration 002)
-- Adds full_name and administrator approval workflow for self-registered accounts.
-- Existing accounts (including the primary administrator) default to 'approved'.

ALTER TABLE users ADD COLUMN full_name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('pending', 'approved', 'rejected'));
ALTER TABLE users ADD COLUMN approved_by TEXT;
ALTER TABLE users ADD COLUMN approved_at TEXT;
CREATE INDEX IF NOT EXISTS idx_users_approval ON users(approval_status, created_at DESC);
