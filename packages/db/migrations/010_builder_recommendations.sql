-- Builder recommendations: context-aware "top picks" for feats and powers.
-- Populated manually with well-known optimization choices per class/race/level range.
-- The score field allows ranking within a context window.

CREATE TABLE IF NOT EXISTS builder_recommendations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category      TEXT NOT NULL,            -- 'feat', 'power', 'item'
  context_class TEXT,                     -- class name this applies to, NULL = any
  context_race  TEXT,                     -- race name, NULL = any
  context_level_min INT,
  context_level_max INT,
  entry_id      UUID REFERENCES entries(id) ON DELETE CASCADE,
  score         FLOAT NOT NULL DEFAULT 1.0,
  reason        TEXT,                     -- e.g. "Popular for Ranger builds"
  source        TEXT NOT NULL DEFAULT 'manual', -- 'manual', 'popularity', 'computed'
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_recommendations_context
  ON builder_recommendations (category, context_class, context_level_min, context_level_max);

CREATE INDEX idx_recommendations_entry
  ON builder_recommendations (entry_id);
