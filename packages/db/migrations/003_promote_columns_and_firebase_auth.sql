-- Heroic 4e: Promote frequently-queried fields + Firebase Auth readiness
--
-- COLUMN PROMOTIONS:
-- These fields were in the JSONB `fields` column but are needed as
-- first-class indexed columns because they appear in hot query paths.
--
-- Power queries (10,864 rows, the largest category):
--   "Show Ranger encounter attack powers at level 7" needs:
--     category + class_name + power_usage + level + power_type
--   "Show all close burst powers with Fire keyword" needs:
--     category + attack_type + keywords
--   List display needs: display_text, short_description
--
-- Item queries (10,207 rows):
--   "Show uncommon head slot items level 5-10" needs:
--     category + rarity + item_slot + level
--   "Show all weapons under 1000gp" needs:
--     category + magic_item_type + gold_cost
--
-- Character builder:
--   Power selection is class_name + level + power_usage indexed.
--   Equipment selection is magic_item_type + item_slot + level + gold_cost.
--
-- Feat queries (3,710 rows):
--   "Show heroic feats" -- tier is already a column, good.
--   List display needs short_description.
--
-- These promotions avoid JSONB extraction in WHERE clauses on the
-- read-heavy API paths. The JSONB `fields` column still holds
-- everything for the detail view and ad-hoc queries.

-- ── Power-specific columns ───────────────────────────────────

ALTER TABLE entries ADD COLUMN class_name       TEXT;
ALTER TABLE entries ADD COLUMN attack_type      TEXT;
ALTER TABLE entries ADD COLUMN display_text     TEXT;
ALTER TABLE entries ADD COLUMN short_description TEXT;

-- class_name: supports "powers for my Ranger" — the single most
-- important character builder query. Without this index, that
-- query scans all 10k power rows through JSONB.
CREATE INDEX idx_entries_class_name ON entries (class_name) WHERE class_name IS NOT NULL;

-- Composite index for the character builder power picker:
-- "encounter attack powers for Ranger at level 7 or below"
CREATE INDEX idx_entries_power_picker
  ON entries (category, class_name, level, power_usage)
  WHERE category = 'power';

-- attack_type: Melee/Ranged/Close/Area/Personal — common filter
CREATE INDEX idx_entries_attack_type ON entries (attack_type) WHERE attack_type IS NOT NULL;

-- ── Item-specific columns ────────────────────────────────────

ALTER TABLE entries ADD COLUMN magic_item_type  TEXT;
ALTER TABLE entries ADD COLUMN rarity           TEXT;
ALTER TABLE entries ADD COLUMN item_slot        TEXT;
ALTER TABLE entries ADD COLUMN gold_cost        INT;

-- magic_item_type: Armor/Weapon/Implement/Wondrous/etc — fundamental split
CREATE INDEX idx_entries_magic_item_type ON entries (magic_item_type) WHERE magic_item_type IS NOT NULL;

-- rarity: Common/Uncommon/Rare — very common filter for items
CREATE INDEX idx_entries_rarity ON entries (rarity) WHERE rarity IS NOT NULL;

-- item_slot: Head/Neck/Waist/etc — "what can I put in my ring slot?"
CREATE INDEX idx_entries_item_slot ON entries (item_slot) WHERE item_slot IS NOT NULL;

-- Composite index for the character builder equipment picker:
-- "uncommon weapons level 5-10 under 5000gp"
CREATE INDEX idx_entries_item_picker
  ON entries (category, magic_item_type, level, rarity)
  WHERE category = 'item';

-- ── Prereqs as first-class column ────────────────────────────
-- Prereqs appear on ~12k elements and are displayed in list views
-- for feats, paragon paths, epic destinies. Also used for the
-- character builder's "which feats can I take?" validation.

ALTER TABLE entries ADD COLUMN prereqs       TEXT;
ALTER TABLE entries ADD COLUMN print_prereqs TEXT;

-- ── Update search trigger to include promoted fields ─────────

CREATE OR REPLACE FUNCTION entries_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector := to_tsvector('english',
    coalesce(NEW.name, '') || ' ' ||
    coalesce(NEW.search_text, '') || ' ' ||
    coalesce(NEW.flavor, '') || ' ' ||
    coalesce(NEW.short_description, '') || ' ' ||
    coalesce(array_to_string(NEW.keywords, ' '), '') || ' ' ||
    coalesce(NEW.class_name, '')
  );
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ══════════════════════════════════════════════════════════════
-- FIREBASE AUTH IDENTITY MAPPING
-- ══════════════════════════════════════════════════════════════
-- The app will use Firebase Auth for authentication.
-- Firebase manages credentials; we store the mapping to our
-- internal user UUID plus any app-level user data.
--
-- Flow:
--   1. User signs in via Firebase Auth (Google, email, etc.)
--   2. Frontend sends Firebase ID token to our API
--   3. API verifies token, extracts firebase_uid
--   4. API looks up or creates user row by firebase_uid
--   5. All subsequent queries use our internal UUID
--
-- This keeps Firebase as an auth layer only. If we ever swap
-- auth providers, we update this mapping table, not the entire
-- user data model.
-- ══════════════════════════════════════════════════════════════

-- Drop the old password_hash column — Firebase handles credentials
ALTER TABLE users DROP COLUMN IF EXISTS password_hash;

-- Add Firebase identity fields
ALTER TABLE users ADD COLUMN firebase_uid  TEXT UNIQUE;
ALTER TABLE users ADD COLUMN auth_provider TEXT;       -- 'google', 'email', 'anonymous', etc.
ALTER TABLE users ADD COLUMN avatar_url    TEXT;
ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ;

-- Make username optional (Firebase users may only have email)
ALTER TABLE users ALTER COLUMN username DROP NOT NULL;

-- The primary lookup for auth is by firebase_uid
CREATE INDEX idx_users_firebase_uid ON users (firebase_uid) WHERE firebase_uid IS NOT NULL;
