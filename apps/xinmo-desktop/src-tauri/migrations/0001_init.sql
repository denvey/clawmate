PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'todo',
  priority INTEGER NOT NULL DEFAULT 1,
  tier TEXT NOT NULL DEFAULT 'side',
  due_at TEXT,
  estimated_pomodoros INTEGER,
  completed_pomodoros INTEGER NOT NULL DEFAULT 0,
  objective_id TEXT,
  key_result_id TEXT,
  project_id TEXT,
  classification_status TEXT NOT NULL DEFAULT 'unclassified',
  classification_confidence REAL,
  classification_reason TEXT,
  classification_locked INTEGER NOT NULL DEFAULT 0,
  origin_type TEXT NOT NULL DEFAULT 'migration',
  origin_agent_id TEXT,
  origin_channel TEXT,
  origin_created_at TEXT,
  codex_thread_id TEXT,
  ai_session TEXT,
  codex_project_id TEXT,
  workflow_state TEXT,
  acceptance_criteria TEXT NOT NULL DEFAULT '[]',
  acceptance_evidence TEXT NOT NULL DEFAULT '[]',
  review_note TEXT,
  provider TEXT NOT NULL DEFAULT 'local',
  external_url TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS task_attachments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_name TEXT,
  local_path TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_task_attachments_task ON task_attachments(task_id, created_at);

CREATE TABLE IF NOT EXISTS codex_projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  workspace_path TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  primary_key_result_id TEXT NOT NULL,
  supporting_key_result_ids TEXT NOT NULL DEFAULT '[]',
  due_at TEXT,
  feishu_task_list_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'synced'
);

CREATE TABLE IF NOT EXISTS daily_candidates (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  task_id TEXT,
  proposed_title TEXT,
  objective_id TEXT,
  key_result_id TEXT,
  project_id TEXT,
  reason TEXT NOT NULL,
  score REAL NOT NULL,
  estimated_pomodoros INTEGER,
  generated_by_agent_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classification_jobs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS objectives (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL,
  weight REAL NOT NULL,
  provider TEXT NOT NULL,
  external_url TEXT,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS key_results (
  id TEXT PRIMARY KEY,
  objective_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  progress REAL NOT NULL,
  weight REAL NOT NULL,
  due_at TEXT,
  provider TEXT NOT NULL,
  external_url TEXT,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY,
  focus_session_id TEXT,
  task_id TEXT,
  description TEXT NOT NULL,
  project TEXT,
  started_at TEXT NOT NULL,
  stopped_at TEXT,
  duration_seconds INTEGER,
  provider TEXT NOT NULL DEFAULT 'local',
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS activity_summaries (
  id TEXT PRIMARY KEY,
  focus_session_id TEXT,
  task_id TEXT,
  captured_at TEXT NOT NULL,
  category TEXT NOT NULL,
  applications TEXT NOT NULL,
  alignment TEXT NOT NULL,
  confidence REAL NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  task_title TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  outcome TEXT,
  accumulated_seconds INTEGER NOT NULL DEFAULT 0,
  last_capture_elapsed_seconds INTEGER NOT NULL DEFAULT 0,
  last_deviation_alert_elapsed_seconds INTEGER NOT NULL DEFAULT -1800,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_plans (
  date TEXT PRIMARY KEY,
  task_ids TEXT NOT NULL,
  note TEXT,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'synced'
);

CREATE TABLE IF NOT EXISTS daily_summaries (
  date TEXT PRIMARY KEY,
  planned INTEGER NOT NULL,
  completed INTEGER NOT NULL,
  completion_rate REAL NOT NULL,
  overdue INTEGER NOT NULL,
  unfinished INTEGER NOT NULL,
  tracked_seconds INTEGER NOT NULL,
  planned_task_ids TEXT NOT NULL,
  completed_task_ids TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS supervision_schedules (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'synced'
);

CREATE TABLE IF NOT EXISTS gamification_state (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS companion_state (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  base_revision INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS recommendations (
  task_id TEXT PRIMARY KEY,
  score REAL NOT NULL,
  reasons TEXT NOT NULL,
  suggested_pomodoros INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_key_results_objective ON key_results(objective_id);
CREATE INDEX IF NOT EXISTS idx_time_entries_active ON time_entries(stopped_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_time_entries_single_active
  ON time_entries((1)) WHERE stopped_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_activity_summaries_captured ON activity_summaries(captured_at);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_started ON focus_sessions(started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_focus_sessions_single_active
  ON focus_sessions((1)) WHERE ended_at IS NULL AND status IN ('running', 'paused');
CREATE INDEX IF NOT EXISTS idx_outbox_created_at ON outbox(created_at);
