-- 024: Draconic Spellcaster covers Thundering Breath (errata; community
-- CB fix). The feat's per-breath-type statadds were missing the thunder
-- pair, so a dragonborn with Thundering Breath lost the feat's bonus.
-- Shape matches the existing acid/cold/fire statadds on the same feat.
UPDATE raw_elements
SET rules = rules || '[
  {"tag":"statadd","attrs":{"name":"arcane,thunder:attack","type":"feat","value":"+Draconic Spellcaster","requires":"Thundering Breath"}},
  {"tag":"statadd","attrs":{"name":"arcane,thunder:damage","type":"feat","value":"+Draconic Spellcaster","requires":"Thundering Breath"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1125'
  AND NOT (rules::text LIKE '%arcane,thunder%');
