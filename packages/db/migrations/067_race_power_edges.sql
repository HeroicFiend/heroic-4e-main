-- 067: race → racial power graph edges by class_name match.
--
-- Race pages' "Features & Powers" only showed powers whose edge existed in
-- the imported graph, which in practice meant a same-named racial trait
-- (Dragon Breath trait + Dragon Breath power). Races whose trait names
-- differ from their power names never got the edge: Hobgoblin (Hobgoblin
-- Resilience), Githyanki (Telekinetic Leap), Githzerai (Iron Mind),
-- Shardmind (Shard Swarm) — tracker Y5cKAkBNrlKTOSHo4FUB.
--
-- Racial powers carry class_name = the race's exact name, so the edge set
-- is derivable. Display-only read path (Related / Features & Powers), same
-- idempotent pattern as 046/054.

INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship, metadata)
SELECT r.id, p.id, 'grants', '{"type":"Power","level":null}'::jsonb
FROM entries r
JOIN entries p
  ON p.category = 'power'
 AND p.class_name = r.name
WHERE r.category = 'race'
ON CONFLICT (from_entry_id, to_entry_id, relationship) DO NOTHING;
