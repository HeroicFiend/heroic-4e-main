-- Add is_homebrew flag and homebrew_source attribution to entries table
-- Tags non-official content so it can be filtered by users
ALTER TABLE entries ADD COLUMN IF NOT EXISTS is_homebrew boolean DEFAULT false;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS homebrew_source text;

-- Tag known homebrew sources
UPDATE entries SET is_homebrew = true, homebrew_source = 'Garthanos'
  WHERE source_book = 'Martial Power III';

UPDATE entries SET is_homebrew = true, homebrew_source = 'Lance'
  WHERE source_book LIKE '%Lance%';

UPDATE entries SET is_homebrew = true, homebrew_source = 'Tivaan'
  WHERE source_book LIKE 'Tivaan%';

UPDATE entries SET is_homebrew = true, homebrew_source = 'Unknown'
  WHERE source_book = 'Home Game';

UPDATE entries SET is_homebrew = true, homebrew_source = 'Unknown'
  WHERE source_book = 'Racial Variants Volume 1';
