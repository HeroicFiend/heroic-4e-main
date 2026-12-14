-- 023: restored the stat lines of 984 elements that the original import lost to duplicate-named fields.
--
-- The statements of this migration are not kept in this repository.
-- It changed compendium rows only, and most of it was the printed text of those rows. Its result is part of
-- the data pack (docs/DATA.md): a database restored from the pack already records this migration as applied.
-- On an empty database it does nothing.
SELECT 1;
