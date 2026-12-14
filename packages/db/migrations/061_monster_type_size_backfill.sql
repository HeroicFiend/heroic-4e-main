-- 061: backfill creature_type / creature_size for monsters from the
-- statblock header ("<span class=type>Small natural humanoid</span>") —
-- both columns were NULL for all 5,327 monsters, blocking the
-- Kobold-Fight-Club-style Type/Size compendium facets (PASS2 quick win).
-- Preview verified 2026-08-22: distribution matches 4e taxonomy
-- (2,544 Medium Humanoid, 487 Large Humanoid, 324 Large Magical Beast…).
-- 'magical beast' must match before 'beast'. search_text untouched
-- (columns are not in the 053 recipe).

UPDATE entries SET
  creature_size = initcap(substring(description from '<span class=type>[^<]*?(Tiny|Small|Medium|Large|Huge|Gargantuan)')),
  creature_type = CASE
    WHEN substring(description from '<span class=type>([^<]*)</span>') ~* 'magical beast' THEN 'Magical Beast'
    WHEN substring(description from '<span class=type>([^<]*)</span>') ~* 'humanoid' THEN 'Humanoid'
    WHEN substring(description from '<span class=type>([^<]*)</span>') ~* 'animate' THEN 'Animate'
    WHEN substring(description from '<span class=type>([^<]*)</span>') ~* 'beast' THEN 'Beast'
  END
WHERE category = 'monster'
  AND creature_type IS NULL
  AND description LIKE '%<span class=type>%';
