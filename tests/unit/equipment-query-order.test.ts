/**
 * The equipment query resolves ties deterministically.
 *
 * `getEquipment`'s `nameExact` branch is what the builder's compound-item base
 * resolution asks ("Aegis Blade +3" -> the Longsword it is printed on), and it
 * takes the FIRST hit. The ORDER BY ranked by search relevance, then level,
 * then name — none of which is unique — so two rows sharing an exact name AND
 * level came back in whatever order the plan happened to produce, and the same
 * character could resolve its base to a different row on a different day.
 *
 * The service needs a live pool to run, and nothing in tests/unit has one
 * (the existing builder-service tests cover the pure `checkFeatEligibility`
 * only). This reads the query text instead: enough to keep the unique final
 * key from being dropped again, and honest about being a source check, not a
 * behavioural one.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(
  new URL('../../packages/server/src/services/builder.ts', import.meta.url)), 'utf8');

describe('the equipment query orders by a unique final key', () => {
  const orderBy = src.split('\n').filter(l => /ORDER BY \$\{equipSearchRank\}/.test(l));

  it('there is exactly one equipment ORDER BY to guard', () => {
    assert.equal(orderBy.length, 1, `saw ${orderBy.length}`);
  });

  it('its last key is the row id, after the rank, level and name keys', () => {
    const line = orderBy[0];
    const keys = line.slice(line.indexOf('ORDER BY')).split(' LIMIT ')[0];
    assert.match(keys, /e\.id ASC\s*$/, `the tiebreaker must be last; saw ${keys.trim()}`);
    assert.ok(keys.indexOf('e.name ASC') < keys.indexOf('e.id ASC'), 'name still sorts before the tiebreaker');
    assert.ok(keys.indexOf('e.level') < keys.indexOf('e.name ASC'), 'level still sorts before name');
  });

  it('the nameExact branch (what compound-base resolution uses) is still an exact match', () => {
    assert.match(src, /params\.nameExact.*LOWER\(e\.name\) = LOWER/, 'nameExact stays a case-insensitive equality');
  });
});
