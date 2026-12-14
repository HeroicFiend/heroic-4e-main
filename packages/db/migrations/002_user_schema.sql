-- Heroic 4e: User & app schema
-- Separated from core data schema so the import pipeline
-- can run without user tables existing.
--
-- Design: multi-user ready from day one. Even if we start
-- with one user, the schema should not need restructuring
-- when we add auth.

-- ============================================================
-- Users
-- ============================================================

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT NOT NULL UNIQUE,
  email         TEXT UNIQUE,
  display_name  TEXT,
  password_hash TEXT,           -- bcrypt; NULL if using OAuth
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- User preferences
-- ============================================================
-- Key-value store for per-user settings. The frontend reads
-- these on login to configure theme, density, layout, etc.
-- Using JSONB value allows structured prefs without schema changes.
-- ============================================================

CREATE TABLE user_preferences (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key       TEXT NOT NULL,      -- 'theme', 'density', 'layout', 'allowed_sources', etc.
  value     JSONB NOT NULL,
  UNIQUE (user_id, key)
);

CREATE INDEX idx_user_prefs ON user_preferences (user_id);

-- ============================================================
-- Saved filters / views
-- ============================================================
-- Users can save filter presets (e.g. "PHB Heroic Powers Only")
-- that persist across sessions. These are stored as structured
-- filter definitions the frontend can re-apply.
-- ============================================================

CREATE TABLE saved_filters (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  category    TEXT,             -- Which compendium category, or NULL for global
  filters     JSONB NOT NULL,  -- { sources: [...], levels: [1,10], keywords: [...], ... }
  is_pinned   BOOLEAN DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_saved_filters_user ON saved_filters (user_id);

-- ============================================================
-- Homebrew packs
-- ============================================================
-- A homebrew pack is a user-created collection of custom entries.
-- Other users can enable/disable packs. Entries in a pack use
-- the same entries table with source_system = 'homebrew'.
-- ============================================================

CREATE TABLE homebrew_packs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  is_public   BOOLEAN DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE homebrew_pack_entries (
  pack_id   UUID NOT NULL REFERENCES homebrew_packs(id) ON DELETE CASCADE,
  entry_id  UUID NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  PRIMARY KEY (pack_id, entry_id)
);

-- ============================================================
-- User source preferences (allowed/hidden sources)
-- ============================================================
-- Rather than filtering every query, users configure which
-- source books they want to see. The API applies this filter
-- server-side for all compendium queries.
-- ============================================================

CREATE TABLE user_source_settings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_book_id UUID NOT NULL REFERENCES source_books(id) ON DELETE CASCADE,
  is_allowed    BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (user_id, source_book_id)
);

CREATE INDEX idx_user_sources ON user_source_settings (user_id);
