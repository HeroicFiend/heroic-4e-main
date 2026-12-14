-- 107: the three rows of site_content (migration 106): the monster builder's 31 themes and 68 templates and the ghost character template, as the JSON the client reads.
--
-- The statements of this migration are not kept in this repository.
-- It filled the site_content table only, and most of it was printed text from the books. Its result is part of
-- the data pack (docs/DATA.md): a database restored from the pack already records this migration as applied.
-- Without the rows the API answers 404 for each key and the pages that use them say so in one line.
-- `npm run check:site-content` checks what an API serves.
-- On an empty database it does nothing.
SELECT 1;
