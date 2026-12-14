-- Heroic 4e: Promoted columns for DM content
--
-- Monster entries (5,326) need filterable columns for the compendium:
-- "Show all level 5 Brute Minions" needs combat_role + group_role + level indexed.
-- These fields exist in the iws listing data as structured columns.

ALTER TABLE entries ADD COLUMN combat_role TEXT;   -- Brute, Lurker, Skirmisher, Controller, Artillery, Soldier
ALTER TABLE entries ADD COLUMN group_role  TEXT;   -- Solo, Elite, Standard, Minion
ALTER TABLE entries ADD COLUMN creature_size TEXT;  -- Tiny, Small, Medium, Large, Huge, Gargantuan
ALTER TABLE entries ADD COLUMN creature_type TEXT;  -- Natural Beast, Fey Humanoid, etc.

CREATE INDEX idx_entries_combat_role ON entries (combat_role) WHERE combat_role IS NOT NULL;
CREATE INDEX idx_entries_group_role  ON entries (group_role)  WHERE group_role IS NOT NULL;

-- Composite index for monster filtering:
-- "Level 5 Brute Minions from Monster Manual"
CREATE INDEX idx_entries_monster_filter
  ON entries (category, level, combat_role, group_role)
  WHERE category = 'monster';
