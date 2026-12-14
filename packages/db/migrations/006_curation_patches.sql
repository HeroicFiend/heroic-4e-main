-- Heroic 4e: Curation patch layer
--
-- Design: all data corrections go here, never overwriting raw imported data.
-- Each patch records exactly what it changes, why, and at what confidence.
-- Patches can be reviewed, approved, rejected, or reverted.
-- The API merges patches at read time.

CREATE TABLE curation_patches (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id        UUID REFERENCES entries(id) ON DELETE CASCADE,
  internal_id     TEXT,                         -- for reference even if entry is re-imported
  category        TEXT NOT NULL,                -- which category this patch targets
  field           TEXT NOT NULL,                -- which column/field is patched
  original_value  TEXT,                         -- what the import produced
  patched_value   TEXT NOT NULL,                -- what the corrected value should be
  reason          TEXT NOT NULL,                -- human-readable explanation
  confidence      TEXT NOT NULL DEFAULT 'high', -- high, medium, low
  patch_type      TEXT NOT NULL,                -- 'pattern', 'one_off', 'inference'
  pattern_id      TEXT,                         -- links pattern-based patches to their rule
  source_system   TEXT,                         -- which source the entry came from
  status          TEXT NOT NULL DEFAULT 'proposed', -- proposed, approved, applied, rejected
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_at      TIMESTAMPTZ
);

CREATE INDEX idx_patches_entry ON curation_patches (entry_id);
CREATE INDEX idx_patches_status ON curation_patches (status);
CREATE INDEX idx_patches_pattern ON curation_patches (pattern_id) WHERE pattern_id IS NOT NULL;
CREATE INDEX idx_patches_category ON curation_patches (category, field);

-- Pattern registry: describes recurring fix patterns
CREATE TABLE curation_patterns (
  id              TEXT PRIMARY KEY,             -- e.g. 'prereq_long_ability', 'prereq_any_class'
  description     TEXT NOT NULL,
  affected_field  TEXT NOT NULL,
  match_rule      TEXT NOT NULL,                -- human-readable description of what matches
  transform_rule  TEXT NOT NULL,                -- what the fix does
  confidence      TEXT NOT NULL DEFAULT 'high',
  entry_count     INT DEFAULT 0,               -- how many entries this pattern affects
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
