-- Pinoyflux Local SQLite Schema (Migration 001)
-- Compatible with Node.js built-in node:sqlite (DatabaseSync)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'viewer')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  role TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  firmware_version TEXT,
  esp_status TEXT NOT NULL DEFAULT 'offline' CHECK(esp_status IN ('online', 'offline')),
  mcu_power_state TEXT NOT NULL DEFAULT 'unknown' CHECK(mcu_power_state IN ('awake', 'asleep', 'sleep_pending', 'wake_pending', 'unknown')),
  requested_mode TEXT NOT NULL DEFAULT 'AUTO' CHECK(requested_mode IN ('AUTO', 'MAINTENANCE', 'SLEEP')),
  confirmed_mode TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(confirmed_mode IN ('AUTO', 'MAINTENANCE', 'SLEEP', 'UNKNOWN')),
  requested_fan_mode TEXT,
  confirmed_fan_mode TEXT NOT NULL DEFAULT 'UNKNOWN',
  last_heartbeat_at TEXT,
  last_reading_at TEXT,
  last_state_change_at TEXT,
  last_boot_id TEXT,
  last_sequence INTEGER,
  source_type TEXT NOT NULL DEFAULT 'hardware' CHECK(source_type IN ('hardware', 'test')),
  ap_config_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_boots (
  device_id TEXT NOT NULL,
  boot_id TEXT NOT NULL,
  last_sequence INTEGER NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (device_id, boot_id)
);

CREATE TABLE IF NOT EXISTS sensor_readings (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('hardware', 'test')),
  record_kind TEXT NOT NULL DEFAULT 'live' CHECK(record_kind IN ('live', 'periodic', 'buffered', 'sensor_check')),
  boot_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  captured_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  pm25 REAL,
  temperature REAL,
  humidity REAL,
  gas_model TEXT NOT NULL,
  gas_unit TEXT NOT NULL,
  gas_value REAL,
  fan_mode TEXT NOT NULL,
  system_mode TEXT NOT NULL DEFAULT 'AUTO',
  synced_at TEXT,
  UNIQUE(device_id, boot_id, sequence)
);
CREATE INDEX IF NOT EXISTS idx_readings_device_source_time ON sensor_readings(device_id, source, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_readings_kind_source_time ON sensor_readings(record_kind, source, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_readings_received ON sensor_readings(received_at DESC);

CREATE TABLE IF NOT EXISTS system_mode_history (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('hardware', 'test')),
  previous_mode TEXT NOT NULL,
  requested_mode TEXT NOT NULL,
  confirmed_mode TEXT,
  status TEXT NOT NULL CHECK(status IN ('requested', 'confirmed', 'failed', 'timeout')),
  command_id TEXT,
  requested_by TEXT,
  requested_at TEXT NOT NULL,
  confirmed_at TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_mode_history_device_time ON system_mode_history(device_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS hardware_commands (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  command_type TEXT NOT NULL CHECK(command_type IN ('SET_MODE', 'SENSOR_CHECK', 'SET_FAN', 'SLEEP', 'WAKE', 'UPDATE_CONFIG')),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'dispatched', 'acknowledged', 'failed', 'timeout', 'expired', 'cancelled')),
  requested_by TEXT,
  target_source TEXT NOT NULL DEFAULT 'hardware' CHECK(target_source IN ('hardware', 'test')),
  created_at TEXT NOT NULL,
  dispatched_at TEXT,
  expires_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_commands_device_status ON hardware_commands(device_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS command_acknowledgments (
  id TEXT PRIMARY KEY,
  command_id TEXT NOT NULL REFERENCES hardware_commands(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('hardware', 'test')),
  status TEXT NOT NULL CHECK(status IN ('ok', 'error', 'rejected')),
  reported_mode TEXT,
  reported_fan_mode TEXT,
  reported_mcu_state TEXT,
  message TEXT,
  result_json TEXT,
  acknowledged_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_acks_command ON command_acknowledgments(command_id, received_at DESC);

CREATE TABLE IF NOT EXISTS sleep_sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('hardware', 'test')),
  status TEXT NOT NULL CHECK(status IN ('sleep_pending', 'asleep', 'wake_pending', 'completed', 'interrupted', 'unknown')),
  sleep_command_id TEXT,
  wake_command_id TEXT,
  sleep_started_at TEXT NOT NULL,
  wake_at TEXT,
  duration_seconds INTEGER,
  last_known_pm25 REAL,
  last_known_gas REAL,
  last_known_temp REAL,
  last_known_humidity REAL,
  notes TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sleep_device_source_start ON sleep_sessions(device_id, source, sleep_started_at DESC);

CREATE TABLE IF NOT EXISTS testing_sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('hardware', 'test')),
  title TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL CHECK(status IN ('active', 'completed', 'cancelled')),
  log_interval_seconds INTEGER NOT NULL DEFAULT 180,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  expected_logs INTEGER NOT NULL DEFAULT 0,
  actual_logs INTEGER NOT NULL DEFAULT 0,
  missing_intervals INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_testing_source_start ON testing_sessions(source, started_at DESC);

CREATE TABLE IF NOT EXISTS environmental_thresholds (
  metric TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  unit TEXT NOT NULL,
  warning_min REAL,
  warning_max REAL,
  critical_min REAL,
  critical_max REAL,
  hysteresis REAL NOT NULL DEFAULT 0,
  cooldown_seconds INTEGER NOT NULL DEFAULT 180,
  provisional INTEGER NOT NULL DEFAULT 1,
  recommendation_warning TEXT NOT NULL,
  recommendation_critical TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('hardware', 'test')),
  metric TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('threshold', 'connectivity', 'stale_data', 'invalid_data', 'command')),
  severity TEXT NOT NULL CHECK(severity IN ('info', 'warning', 'critical')),
  status TEXT NOT NULL CHECK(status IN ('open', 'acknowledged', 'resolved')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  recommendation TEXT,
  measured_value REAL,
  threshold_value REAL,
  unit TEXT,
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL,
  last_triggered_at TEXT NOT NULL,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  resolved_at TEXT,
  resolved_by TEXT,
  duration_seconds INTEGER
);
CREATE INDEX IF NOT EXISTS idx_alerts_status_source ON alerts(status, source, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_metric_status ON alerts(device_id, source, metric, category, status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details_json TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS sync_queue (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL DEFAULT 'upsert',
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'processing', 'synced', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 12,
  next_retry_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  synced_at TEXT,
  UNIQUE(entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_sync_status_retry ON sync_queue(status, next_retry_at ASC);

CREATE TABLE IF NOT EXISTS system_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
