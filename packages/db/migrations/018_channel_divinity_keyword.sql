-- 018: Channel Divinity keyword normalization
--
-- Report (Discord, 2026-07-23): "Healer's Mercy isn't flagged
-- as a channel divinity power." Root cause is a book-era layout split the
-- import preserved faithfully: PHB-era cards carry "Channel Divinity" in
-- the KEYWORD line (Divine Fortune: "Encounter ✦ Channel Divinity,
-- Divine"), while Divine-Power-era cards carry a "Channel Divinity:" BODY
-- line instead (stored as fields->'Channel Divinity' = "You can use only
-- one channel divinity power per encounter"). IWS cross-checked
-- (power7885/1746/5331 line-form, power1589 keyword-form) — both forms
-- mark the same rules concept, and the Rules Compendium treats Channel
-- Divinity as a power keyword. Search, filtering, and any future
-- one-CD-per-encounter support need the keyword present uniformly.
--
-- Scope: 91 powers on the 2026-07-23 local survey (all powers carrying
-- the field but not the keyword). Idempotent.

UPDATE entries
SET keywords = array_append(keywords, 'Channel Divinity'),
    fields = jsonb_set(
      fields,
      '{Keywords}',
      to_jsonb(
        CASE
          WHEN COALESCE(fields->>'Keywords', '') = '' THEN 'Channel Divinity'
          ELSE 'Channel Divinity, ' || (fields->>'Keywords')
        END
      )
    )
WHERE category = 'power'
  AND fields ? 'Channel Divinity'
  AND NOT ('Channel Divinity' = ANY(keywords));
