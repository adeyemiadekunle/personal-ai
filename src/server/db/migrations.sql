PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS owner_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  passcode_hash TEXT NOT NULL,
  passcode_salt TEXT NOT NULL,
  device_label TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  public_key_b64 TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  device_label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS totp_secrets (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  encrypted_secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  verified_at INTEGER
);

CREATE TABLE IF NOT EXISTS pending_approvals (
  action_id TEXT PRIMARY KEY,
  turn_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  base_tier INTEGER NOT NULL,
  effective_tier INTEGER NOT NULL,
  tainted INTEGER NOT NULL DEFAULT 0,
  taint_sources_json TEXT NOT NULL DEFAULT '[]',
  escalated_by_taint INTEGER NOT NULL DEFAULT 0,
  args_json TEXT NOT NULL,
  canonical_args TEXT NOT NULL,
  args_hash TEXT NOT NULL,
  challenge_hex TEXT NOT NULL,
  reason TEXT NOT NULL,
  nonce TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  turn_id TEXT,
  action_id TEXT,
  event TEXT NOT NULL,
  tool TEXT,
  tier INTEGER,
  tainted INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS memory_episodic (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  turn_id TEXT NOT NULL,
  workflow TEXT NOT NULL,
  summary TEXT NOT NULL,
  tools_used_json TEXT NOT NULL DEFAULT '[]',
  tainted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_semantic (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  rule_text TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_semantic_fts USING fts5(
  rule_text,
  category,
  content='memory_semantic',
  content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS memory_semantic_ai AFTER INSERT ON memory_semantic BEGIN
  INSERT INTO memory_semantic_fts(rowid, rule_text, category)
  VALUES (new.id, new.rule_text, new.category);
END;

CREATE TRIGGER IF NOT EXISTS memory_semantic_ad AFTER DELETE ON memory_semantic BEGIN
  INSERT INTO memory_semantic_fts(memory_semantic_fts, rowid, rule_text, category)
  VALUES ('delete', old.id, old.rule_text, old.category);
END;

CREATE TRIGGER IF NOT EXISTS memory_semantic_au AFTER UPDATE ON memory_semantic BEGIN
  INSERT INTO memory_semantic_fts(memory_semantic_fts, rowid, rule_text, category)
  VALUES ('delete', old.id, old.rule_text, old.category);
  INSERT INTO memory_semantic_fts(rowid, rule_text, category)
  VALUES (new.id, new.rule_text, new.category);
END;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL,
  device_label TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  cron_label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER,
  next_run_at INTEGER,
  last_status TEXT NOT NULL DEFAULT 'idle'
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  trigger_type TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  fx_session_id TEXT,
  title TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT 'gemini-helium',
  effort TEXT NOT NULL DEFAULT 'default',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT,
  text TEXT NOT NULL,
  meta TEXT,
  usage_json TEXT,
  timestamp INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS live_mcp_servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  prompt TEXT NOT NULL,
  expected_layers TEXT NOT NULL DEFAULT 'Layer 1-2 Automated',
  security_note TEXT NOT NULL DEFAULT 'Runs under PolicyEngine fail-closed risk tiers and taint tracking.',
  schedule_label TEXT NOT NULL DEFAULT 'Manual only',
  interval_minutes INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_tier_overrides (
  tool_name TEXT PRIMARY KEY,
  tier INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
