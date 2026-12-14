-- 106: site_content — public site content only, served to anyone by key. Never a person's data and never a secret.
-- (0.8.369)
--
-- Some tables the site shows are not compendium entries: the monster themes and functional templates the monster
-- builder applies, and the ghost character template. They used to be typed into the client's source; the game's
-- own text belongs with the compendium, which is distributed separately (the data pack), so they live here now.
-- One row per key; `content` is the JSON the client reads; `format` is the shape of that JSON (1 today), so an
-- older client can tell content it cannot read from content that is missing. The API only reads this table
-- (GET /api/site-content/:key); nothing a user does writes to it.
--
-- Schema only: the rows come from migration 107 (later, from the data pack). Idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS site_content (
  key        text        PRIMARY KEY CHECK (key ~ '^[a-z0-9-]{1,64}$'),
  format     integer     NOT NULL DEFAULT 1 CHECK (format > 0),
  content    jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE site_content IS 'Public site content by key (monster themes and templates, character templates): served to anyone, read-only for the API, never user data or secrets (migration 106).';
COMMENT ON COLUMN site_content.format IS 'Shape of content; a client reads only the formats it knows.';

COMMIT;
