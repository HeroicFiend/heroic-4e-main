-- Heroic 4e: Enrichment columns for normalized data quality
--
-- Philosophy: original XML-derived values are preserved.
-- New columns hold normalized/enriched versions with clear provenance.
-- No original data is overwritten or dropped.

-- ── attack_type_base: simplified attack delivery type ────────
-- Original attack_type holds the full XML string like "Close burst 3 within 10 squares".
-- attack_type_base holds only the delivery mechanism: Melee, Ranged, Close, Area, Personal, Special.
-- This enables the "show all Melee powers" filter without losing range/burst detail.

ALTER TABLE entries ADD COLUMN attack_type_base TEXT;
CREATE INDEX idx_entries_attack_type_base ON entries (attack_type_base) WHERE attack_type_base IS NOT NULL;

-- Composite index for power filtering using base type
CREATE INDEX idx_entries_power_base_filter
  ON entries (category, attack_type_base, class_name, level)
  WHERE category = 'power';

-- ── power_source_name: what granted/defined this power ───────
-- The existing class_name column was extracted from Display text and contains
-- class names, paragon path names, race names, skill names, "Feat", etc.
-- Renaming concept: class_name stays as-is (display-text-derived),
-- but we track which actual Class entry this power belongs to
-- via the relationships table. No schema change needed for that -- it's a query pattern.
-- However, we add a comment for documentation:
COMMENT ON COLUMN entries.class_name IS 'Extracted from Display text. May contain class, paragon path, race, skill, or feature names. Use entry_relationships for authoritative class membership.';
COMMENT ON COLUMN entries.attack_type IS 'Full attack type string from XML, e.g. "Close burst 3 within 10 squares". See attack_type_base for simplified filter value.';
COMMENT ON COLUMN entries.attack_type_base IS 'Normalized base attack type: Melee, Ranged, Close, Area, Personal, Special. Derived from attack_type prefix.';
