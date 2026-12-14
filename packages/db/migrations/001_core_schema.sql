-- Heroic 4e: Core schema
-- Target: PostgreSQL 15+
-- Design: XML-first import with app/user/search readiness
--
-- Key decisions documented inline for future maintainers.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pg_trgm";    -- trigram indexes for LIKE/similarity search

-- ============================================================
-- Import provenance
-- ============================================================
-- Every import run is tracked so we can:
-- - detect re-imports of the same file
-- - attribute any data row to the run that created it
-- - support dry-run mode
-- ============================================================

CREATE TABLE import_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system TEXT    NOT NULL,        -- 'cb_xml', 'sheepy_export', 'homebrew', etc.
  source_file   TEXT,
  source_hash   TEXT,                    -- SHA-256 of source file
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  status        TEXT    NOT NULL DEFAULT 'running',
  element_count INT     DEFAULT 0,
  error_count   INT     DEFAULT 0,
  options       JSONB   DEFAULT '{}',
  notes         TEXT
);

-- ============================================================
-- Source books
-- ============================================================
-- Denormalized source lookup. Seeded from XML 'source' elements
-- and Sheep-y abbreviation map. The API uses this for filtering
-- ("show only PHB content") and the frontend for display.
-- ============================================================

CREATE TABLE source_books (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL UNIQUE,
  abbreviation  TEXT,
  book_type     TEXT,                    -- 'core', 'supplement', 'magazine', etc.
  publisher     TEXT DEFAULT 'Wizards of the Coast',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- Raw elements: exact XML data, untouched
-- ============================================================
-- One row per <RulesElement> from the XML.
-- The raw_xml column preserves the exact source for re-parsing.
-- The specifics/rules JSONB columns are structured extractions
-- for querying without re-parsing XML.
--
-- This table is write-once per import. ~38k rows for the full XML.
-- ============================================================

CREATE TABLE raw_elements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_run_id   UUID    NOT NULL REFERENCES import_runs(id),
  internal_id     TEXT    NOT NULL,      -- e.g. "ID_FMP_POWER_10"
  name            TEXT    NOT NULL,
  element_type    TEXT    NOT NULL,      -- Original XML type: "Power", "Feat", etc.
  category        TEXT    NOT NULL,      -- Normalized category slug
  source_book     TEXT,                  -- From source= attribute
  revision_date   TEXT,
  prereqs         TEXT,
  print_prereqs   TEXT,
  flavor          TEXT,
  specifics       JSONB   NOT NULL DEFAULT '{}',
  rules           JSONB   NOT NULL DEFAULT '[]',
  category_refs   TEXT[],               -- From <Category> element
  narrative_text  TEXT,                  -- Free-form text outside tags
  raw_xml         TEXT    NOT NULL,      -- Full original XML preserved

  UNIQUE (import_run_id, internal_id)
);

CREATE INDEX idx_raw_el_internal_id ON raw_elements (internal_id);
CREATE INDEX idx_raw_el_type ON raw_elements (element_type);
CREATE INDEX idx_raw_el_category ON raw_elements (category);
CREATE INDEX idx_raw_el_import ON raw_elements (import_run_id);

-- ============================================================
-- Entries: normalized, search-ready compendium entries
-- ============================================================
-- This is the main table the API reads from. One row per
-- browsable/linkable game entity. Designed for:
-- - fast filtered list queries (category + level + source)
-- - full-text search via tsvector
-- - JSONB fields for category-specific data
-- - GIN indexes for keyword/array searches
--
-- The server maps these rows to CompendiumEntry DTOs.
-- Denormalized fields (keywords[], source_book, tier) exist
-- to avoid JOINs on the hot read path.
-- ============================================================

CREATE TABLE entries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  internal_id     TEXT    NOT NULL UNIQUE,  -- FK-like back to raw_elements
  category        TEXT    NOT NULL,
  name            TEXT    NOT NULL,
  level           INT,
  tier            TEXT,                     -- 'heroic', 'paragon', 'epic'
  source_book     TEXT,
  source_book_id  UUID    REFERENCES source_books(id),
  keywords        TEXT[]  DEFAULT '{}',
  action_type     TEXT,                     -- 'Standard Action', 'Minor Action', etc.
  power_usage     TEXT,                     -- 'At-Will', 'Encounter', 'Daily'
  power_type      TEXT,                     -- 'Attack', 'Utility', 'Feature'
  fields          JSONB   DEFAULT '{}',     -- All <specific> values, cleaned
  flavor          TEXT,
  description     TEXT,                     -- Narrative body text
  rules_text      TEXT,                     -- Human-readable rules summary
  search_text     TEXT,                     -- Denormalized concat for FTS
  search_vector   tsvector,                 -- Computed FTS vector

  -- Provenance
  source_system   TEXT    NOT NULL DEFAULT 'cb_xml',
  first_import_id UUID    REFERENCES import_runs(id),
  last_import_id  UUID    REFERENCES import_runs(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Primary query indexes (these support the main compendium list views)
CREATE INDEX idx_entries_category        ON entries (category);
CREATE INDEX idx_entries_category_level  ON entries (category, level);
CREATE INDEX idx_entries_category_source ON entries (category, source_book);
CREATE INDEX idx_entries_name            ON entries (name);
CREATE INDEX idx_entries_source_book     ON entries (source_book);

-- Keyword search (supports "show all powers with Fire keyword")
CREATE INDEX idx_entries_keywords ON entries USING GIN (keywords);

-- Full-text search
CREATE INDEX idx_entries_search ON entries USING GIN (search_vector);

-- Trigram index for fuzzy/partial name matching (typeahead search)
CREATE INDEX idx_entries_name_trgm ON entries USING GIN (name gin_trgm_ops);

-- JSONB fields (supports ad-hoc queries into specifics)
CREATE INDEX idx_entries_fields ON entries USING GIN (fields);

-- Auto-update search_vector on insert/update
CREATE OR REPLACE FUNCTION entries_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector := to_tsvector('english',
    coalesce(NEW.name, '') || ' ' ||
    coalesce(NEW.search_text, '') || ' ' ||
    coalesce(NEW.flavor, '') || ' ' ||
    coalesce(array_to_string(NEW.keywords, ' '), '')
  );
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_entries_search
  BEFORE INSERT OR UPDATE ON entries
  FOR EACH ROW EXECUTE FUNCTION entries_search_trigger();

-- ============================================================
-- Entry relationships (cross-reference graph)
-- ============================================================
-- Encodes the graph of grants, prerequisites, class membership,
-- etc. derived from <rules> blocks and <Category> refs.
-- The API uses this for "related entries" panels and the future
-- character builder uses it for dependency resolution.
-- ============================================================

CREATE TABLE entry_relationships (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_entry_id UUID NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  to_entry_id   UUID NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  relationship  TEXT NOT NULL,
  metadata      JSONB DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (from_entry_id, to_entry_id, relationship)
);

CREATE INDEX idx_rel_from ON entry_relationships (from_entry_id, relationship);
CREATE INDEX idx_rel_to   ON entry_relationships (to_entry_id, relationship);

-- ============================================================
-- Enrichments: derived/corrected fields with provenance
-- ============================================================
-- Layered on top of entries. Each row says "for entry X,
-- field Y should be Z, because [source]."
-- This keeps corrections separate from raw import data.
-- The API merges enrichments at read time (or via materialized view).
-- ============================================================

CREATE TABLE enrichments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id    UUID   NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  field       TEXT   NOT NULL,
  value       TEXT   NOT NULL,
  source      TEXT   NOT NULL,  -- 'xml_derived', 'sheepy_logic', 'manual_override', 'computed'
  confidence  TEXT   NOT NULL DEFAULT 'high',
  reason      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (entry_id, field, source)
);

CREATE INDEX idx_enrichments_entry ON enrichments (entry_id);

-- ============================================================
-- Parse issues: problems encountered during import
-- ============================================================

CREATE TABLE parse_issues (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_run_id UUID NOT NULL REFERENCES import_runs(id),
  internal_id   TEXT,
  severity      TEXT NOT NULL DEFAULT 'warning',
  issue_type    TEXT NOT NULL,
  message       TEXT NOT NULL,
  context       JSONB DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_issues_import   ON parse_issues (import_run_id);
CREATE INDEX idx_issues_severity ON parse_issues (severity);
