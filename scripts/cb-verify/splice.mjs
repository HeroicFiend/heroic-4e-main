/**
 * Lane D (0.8.315) — bisect the .dnd4e load failure by splicing two saves together.
 *
 *   node scripts/qa-tmp/splice.mjs <A> <B> <out> <mode>
 *     mode=sheetA-levelB : A's <D20Character …><CharacterSheet>…</CharacterSheet> + B's tail
 *     mode=sheetB-levelA : the other way round
 *
 * "tail" is everything after </CharacterSheet> up to and including </D20Character>.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [, , aPath, bPath, outPath, mode] = process.argv;
const A = readFileSync(aPath, 'utf8');
const B = readFileSync(bPath, 'utf8');

const MARK = '</CharacterSheet>';
function split(s) {
  const i = s.indexOf(MARK);
  if (i < 0) throw new Error('no </CharacterSheet>');
  return { head: s.slice(0, i + MARK.length), tail: s.slice(i + MARK.length) };
}
const a = split(A);
const b = split(B);
const out = mode === 'sheetA-levelB' ? a.head + b.tail
  : mode === 'sheetB-levelA' ? b.head + a.tail
    : (() => { throw new Error('bad mode'); })();
writeFileSync(outPath, out, 'utf8');
console.log('wrote', outPath, out.length, 'bytes');
