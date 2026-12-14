-- Heroic 4e: Cloud-backed saved characters
-- Stores the full builder state as a JSON payload.
-- Versioned so older saves can be migrated forward.

CREATE TABLE saved_characters (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  level       INT NOT NULL DEFAULT 1,
  race_name   TEXT,
  class_name  TEXT,
  payload     JSONB NOT NULL,  -- Full builder state (same shape as JSON export)
  version     INT NOT NULL DEFAULT 1,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_saved_chars_user ON saved_characters (user_id, updated_at DESC);
