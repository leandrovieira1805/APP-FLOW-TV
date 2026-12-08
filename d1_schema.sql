-- FLOW TV — Schema Cloudflare D1 (SQLite)
-- Equivalente completo das tabelas do Supabase

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  admin_password TEXT NOT NULL DEFAULT 'admin123',
  credits_limit INTEGER NOT NULL DEFAULT 50,
  credits_used INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS app_config (
  id TEXT PRIMARY KEY,
  logo TEXT,
  background TEXT,
  banner TEXT,
  banner_link TEXT,
  banners TEXT,
  dns_list TEXT,
  payment_info TEXT,
  payment_status TEXT,
  admin_password TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  email TEXT,
  dns TEXT,
  provider_code TEXT DEFAULT 'GLOBAL',
  is_blocked INTEGER DEFAULT 0,
  pay_url TEXT,
  status TEXT DEFAULT 'active',
  last_login TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS watch_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  content_id INTEGER NOT NULL,
  episode_id TEXT,
  title TEXT NOT NULL,
  poster TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL DEFAULT 0,
  provider_code TEXT DEFAULT 'GLOBAL',
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, content_type, content_id)
);

CREATE TABLE IF NOT EXISTS favorites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  content_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  poster TEXT,
  provider_code TEXT DEFAULT 'GLOBAL',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, content_type, content_id)
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  username TEXT,
  avatar_url TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dns_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  dns_url TEXT NOT NULL,
  username TEXT NOT NULL,
  password TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE NOT NULL,
  logo TEXT,
  background TEXT,
  banners TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_app_users_provider ON app_users(provider_code);
CREATE INDEX IF NOT EXISTS idx_app_users_username ON app_users(username);
CREATE INDEX IF NOT EXISTS idx_watch_history_user ON watch_history(user_id);
CREATE INDEX IF NOT EXISTS idx_watch_history_provider ON watch_history(provider_code);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);
CREATE INDEX IF NOT EXISTS idx_favorites_provider ON favorites(provider_code);
