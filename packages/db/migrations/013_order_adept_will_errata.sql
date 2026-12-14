-- 013 (a second file with this number): an earlier form of 017_order_adept_will_errata.sql, kept for its name only.
--
-- The hosted site's database applied a migration under this name on 2026-07-22. The same day the file was renamed
-- 017 and extended, and 017 was applied as well: everything the first form did, 017 does.
-- A data pack lists the migrations its database has recorded, and a restore refuses a pack that lists a name the
-- repository lacks (docs/DATA.md). So the name stays here, and a pack made from that database restores.
-- It runs nothing. A database that already recorded the name never reads this file.
SELECT 1;
