/**
 * 0.8.351 (O-OPS-B, decision 18): Safari 16.0–16.3 cannot parse a regex lookbehind, so every one in the client's code
 * (and the shared rules grammar it bundles) was rewritten with packages/shared/src/rules/lookbehindFree.ts. These tests
 * hold each rewritten expression against the OLD regex (Node parses lookbehind) on the same inputs: the rules corpus in
 * packages/shared/tests/combat/fixtures (4,700+ printed lines) plus hand-made edge cases.
 *
 *  1. The helper itself against native lookbehind regexes on random text (split, replace, match, matchAll, exec with
 *     g / y / neither, test, search, captures, empty matches, `$` replacements).
 *  2. The shared split constants, each beside the literal it replaced (copied from the old source).
 *  3. Every matcher the app's modules build (they register when `__h4eLookbehindFreeSeen` is set before the import):
 *     its `source` is the old pattern, and old and new agree on every input — split, exec, every global match, replace.
 *  4. The three rewrites that are not the old pattern plus a test (a lookbehind in the MIDDLE of a regex), and the
 *     per-call ones built from run-time pieces, each beside its old regex; source anchors pin the site code to the copy.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

type Seen = RegExp & { source: string; originalFlags: string; alts: unknown[]; withFlags(f: string): RegExp };
const SEEN = new Set<Seen>();
(globalThis as { __h4eLookbehindFreeSeen?: unknown }).__h4eLookbehindFreeSeen = SEEN;

const ROOT = new URL('../../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, ROOT), 'utf8');

type LBModule = typeof import('../../packages/shared/src/rules/lookbehindFree.ts');
let LB: LBModule;
let itemPower: typeof import('../../packages/shared/src/combat/compileItemPower.ts');
// The registry must be set before the modules load, so they are imported here (not hoisted imports).
before(async () => {
  LB = await import('../../packages/shared/src/rules/lookbehindFree.ts');
  // The modules whose matchers are built at import time …
  await import('../../packages/shared/src/combat/compileFeature.ts');
  await import('../../packages/shared/src/combat/compilePcPower.ts');
  await import('../../packages/shared/src/combat/compileMonster.ts');
  itemPower = await import('../../packages/shared/src/combat/compileItemPower.ts');
  const effectText = await import('../../packages/shared/src/combat/effectText.ts');
  const reroll = await import('../../packages/shared/src/combat/rerollGrantText.ts');
  await import('../../packages/shared/src/combat/triggerText.ts');
  await import('../../packages/shared/src/combat/readers/items-1103.ts');
  await import('../../packages/shared/src/rules/powerText.ts');
  await import('../../packages/shared/src/rules/tempHpRiders.ts');
  // … and the ones built per call (inside the readers): one call each builds them.
  reroll.readRerollFeature('You can reroll it.', 'Probe');
  reroll.liftRerollGrants('You can reroll it.', 'Probe');
  effectText.parseEffectText('The target must make an Athletics check. The next creature you hit takes 5 damage. You gain concealment.', {});
});

// ── the corpus ─────────────────────────────────────────────────────────────────────────────────────────────────────
const EDGE = [
  '', '.', ' ', 'a', 'a.b', 'a. b', 'a.  B', 'a.\nB', 'a.\r\n\tB', 'A! B? C; D: E', 'x. . y', 'end.',
  'Hit: 2d6 + Strength modifier damage. Effect: You can shift 1 square. Miss: Half damage.',
  'Attack: Strength vs. AC. Hit: 1[W]. Special: e.g. this one. i.e. that one. vs. Will. Then "Quoted." (Parens.) [Bracket.]',
  'The target gains invisibility until the end of your next turn.', 'You gain invisibility.', 'It has invisibility.',
  'You gain partial invisibility.', 'You gain partial concealment against the target.', 'You become invisible.',
  'If the target cannot spend a healing surge, it regains 5 hit points. You cannot spend healing surges.',
  'If you cannot spend healing surges to regain hit points, nothing. The creature can’t spend a healing surge.',
  'one ally within 5 squares of you can spend a healing surge. You can spend a healing surge. you may spend one healing surge',
  "1d10 + the weapon's enhancement bonus", '2 + the enhancement bonus of this weapon', 'd8 + its enhancement bonus',
  'D6 + 3 + your enhancement bonus + 2', 'twice the enhancement bonus', '12+this item\'s enhancement bonus',
  'a hand crossbow', 'Hand crossbow', 'heavy crossbow', 'superior crossbow', 'crossbow',
  'Choose one of the following effects: • You gain 5 temporary hit points. • You shift 2 squares.',
  'Additionally, choose one of the following.\r• First.\r\t♦ Second.\r* Third. -Fourth', 'Effect:  choose one of the following:',
  'Any ally can choose one of the following effects.', 'X. ? You gain', 'Then choose one of the following benefits.',
  'This bonus increases to +2 at 11th level and +3 at 21st level.', 'Increase this bonus to +3 at 15th level.',
  'At 21st level, increase to 3[W] damage.', 'resist 5, and it increases to 10 at 11th level', 'a +2 bonus, and This bonus increases to +4 at 21st level.',
  'during this encounter', 'who has already used second wind during this encounter', 'until the end of the encounter or until you attack',
  'you gain a +2 power bonus to attack rolls throughout the encounter', 'if you have already used it during this encounter',
  'The next creature you hit takes 5 extra damage. During this encounter, the next enemy that you hit is dazed.',
  'the next Diplomacy check you make', 'an attack roll he or she makes', 'one encounter power that you have already used during this encounter',
  'the target must succeed on an Acrobatics check or fall prone', 'automatically succeeds on an Athletics check', 'can attempt to make a DC 15 Stealth check',
  'Utility Power (Encounter): blah. Attack Power (Daily): bleh. Power (At-Will): blih.', 'an Attack: strength vs. AC', 'Attack: Wisdom vs. Will',
  'Augment 1: one. Augment 2 (Psychic): two.\tAugment 4: four', 'xAugment 1: no',
  '10 + one-half your level', '1d6 + your Charisma modifier', '5 + your Wisdom modifier (9)', 'D10 + your healing surge value',
  'You and each ally gain 5 temporary hit points; and you gain 3, and the target gains 2. you and the target',
  'a thunder attack or a lightning attack', 'ranged attacks or an area attack', 'attack or close attacks',
  'Cost: 15 gpDamage: 1d8Proficient: +3', 'Cost: 5 gp\nDamage: 1d6', 'Drow Long KnifeMilitary one-handed melee weapon',
  'Air Archon ✦ Grunt F Tag F', 'F word ◆ two', 'fey panther’s rival', "o'fey panther",
  'The troll is destroyed. it is destroyed; the creature is destroyed.', 'The zone is destroyed.',
  '5 extra fire damage', 'ongoing 5 fire damage', 'takes 1d6+2 damage', '2[W] + 4 damage', 'total immobilized, immobilized',
];

function strings(v: unknown, out: Set<string>): void {
  if (typeof v === 'string') { if (v.length >= 8 && /[A-Za-z]/.test(v)) out.add(v); return; }
  if (Array.isArray(v)) { for (const x of v) strings(x, out); return; }
  if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
}
const CORPUS: string[] = (() => {
  const out = new Set<string>(EDGE);
  const dir = new URL('packages/shared/tests/combat/fixtures/', ROOT);
  for (const f of readdirSync(dir)) if (f.endsWith('.json')) strings(JSON.parse(readFileSync(new URL(f, dir), 'utf8')), out);
  return [...out];
})();

// ── comparing a matcher with its old regex ─────────────────────────────────────────────────────────────────────────
const show = (m: RegExpExecArray | RegExpMatchArray | null) => m && { index: m.index, all: [...m] };
const ofFlags = (re: RegExp, flags: string): RegExp =>
  (typeof (re as Partial<Seen>).withFlags === 'function' ? (re as Seen).withFlags(flags) : new RegExp(re.source, re.flags.replace(/[gy]/g, '') + flags));

/** Old and new agree on `s`: split, the first match (no g), every match (g), a replace with a function and with `$`s. */
function agree(oldRe: RegExp, neu: RegExp, s: string, label: string): void {
  const base = oldRe.flags.replace(/[gy]/g, '');
  const o1 = new RegExp(oldRe.source, base), n1 = ofFlags(neu, '');
  assert.deepEqual(s.split(n1), s.split(o1), `${label}: split ${JSON.stringify(s.slice(0, 120))}`);
  assert.deepEqual(show(n1.exec(s)), show(o1.exec(s)), `${label}: exec ${JSON.stringify(s.slice(0, 120))}`);
  const og = new RegExp(oldRe.source, `${base}g`), ng = ofFlags(neu, 'g');
  assert.deepEqual([...s.matchAll(ng)].map(show), [...s.matchAll(og)].map(show), `${label}: matchAll ${JSON.stringify(s.slice(0, 120))}`);
  const rep = (...a: unknown[]) => `<${a.slice(0, -2).join('|')}@${a[a.length - 2]}>`;
  assert.equal(s.replace(ng, rep), s.replace(og, rep), `${label}: replace ${JSON.stringify(s.slice(0, 120))}`);
  assert.equal(s.replace(n1, '[$&|$1|$`]'), s.replace(o1, '[$&|$1|$`]'), `${label}: replace $ ${JSON.stringify(s.slice(0, 120))}`);
}
function agreeOnCorpus(oldRe: RegExp, neu: RegExp, label: string): number {
  let hits = 0;
  for (const s of CORPUS) {
    agree(oldRe, neu, s, label);
    if (new RegExp(oldRe.source, oldRe.flags.replace(/[gy]/g, '')).test(s)) hits++;
  }
  return hits;
}

// ── 1. the helper against native lookbehind ─────────────────────────────────────────────────────────────────────────
test('the helper matches native lookbehind on random text: split, replace, match, matchAll, exec (g / y / none), test, search', () => {
  const { LookbehindFree, guarded, behind, notBehind, afterChar, either, both, atStart, notAtStart, splitAfter } = LB;
  let seed = 1105;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const ALPHA = ['a', 'b', '.', ' ', ' ', '\n', '!', 'ab', 'vs.', 'e.g.', 'x', 'F', 'and ', 'you '];
  const text = () => Array.from({ length: Math.floor(rnd() * 24) }, () => ALPHA[Math.floor(rnd() * ALPHA.length)]).join('');
  const cases: Array<[RegExp, InstanceType<LBModule['LookbehindFree']>]> = [
    [/(?<=[.!])\s+/, splitAfter(/[.!]/, /\s+/)],
    [/(?<=\.)\s*/, guarded(/\s*/, behind(/\.$/, 1))],
    [/(?<=a)(?:)/g, guarded(/(?:)/g, behind(/a$/, 1))],
    [/(?<!a)b+/g, guarded(/b+/g, notBehind(/a$/, 1))],
    [/(?:^|(?<=[.!]\s))(a+)(b)?/g, guarded(/(a+)(b)?/g, either(atStart, behind(/[.!]\s$/, 2)))],
    [/(?<=[.!])(?<!\bvs\.)(?<!\be\.g\.)\s+/, splitAfter(/[.!]/, /\s+/, notBehind(/\bvs\.$/, 4), notBehind(/\be\.g\.$/, 5))],
    [/x|(?<=\s)F(?=\s)|(?<!you )and/g, new LookbehindFree([[/x/], [/F(?=\s)/, behind(/\s$/, 1)], [/and/, notBehind(/you $/, 4)]], 'g')],
    [/(?!^)(?<=[^\n])(ab|b)/g, guarded(/(ab|b)/g, both(notAtStart, behind(/[^\n]$/, 1)))],
    [/(?<=\s*)a/y, guarded(/a/y, behind(/\s*$/, Infinity))],
    [/(?<=[.\s])\s*/g, guarded(/\s*/g, afterChar(/[.\s]/))],
  ];
  for (const [oldRe, neu] of cases) {
    assert.equal(neu.source, oldRe.source, 'source gives back the old pattern');
    assert.equal(neu.originalFlags, oldRe.flags);
    for (let i = 0; i < 400; i++) {
      const s = text();
      assert.deepEqual(s.split(neu), s.split(oldRe), `split ${oldRe} ${JSON.stringify(s)}`);
      assert.deepEqual(s.split(neu, 2), s.split(oldRe, 2), `split limit ${oldRe} ${JSON.stringify(s)}`);
      const rep = (...a: unknown[]) => `<${a.slice(0, -2).join('|')}@${a[a.length - 2]}>`;
      oldRe.lastIndex = 0; neu.lastIndex = 0;
      assert.equal(s.replace(neu, rep), s.replace(oldRe, rep), `replace ${oldRe} ${JSON.stringify(s)}`);
      oldRe.lastIndex = 0; neu.lastIndex = 0;
      assert.equal(s.replace(neu, '[$&$1$$$`$\'$9]'), s.replace(oldRe, '[$&$1$$$`$\'$9]'), `replace $ ${oldRe} ${JSON.stringify(s)}`);
      oldRe.lastIndex = 0; neu.lastIndex = 0;
      assert.deepEqual(s.match(neu), s.match(oldRe), `match ${oldRe} ${JSON.stringify(s)}`);
      assert.equal(s.search(neu), s.search(oldRe), `search ${oldRe} ${JSON.stringify(s)}`);
      if (oldRe.global) assert.deepEqual([...s.matchAll(neu)].map(show), [...s.matchAll(oldRe)].map(show), `matchAll ${oldRe}`);
      const start = Math.floor(rnd() * (s.length + 2));
      oldRe.lastIndex = start; neu.lastIndex = start;
      assert.deepEqual(show(neu.exec(s)), show(oldRe.exec(s)), `exec from ${start} ${oldRe} ${JSON.stringify(s)}`);
      assert.equal(neu.lastIndex, oldRe.lastIndex, `lastIndex after exec ${oldRe}`);
      oldRe.lastIndex = 0; neu.lastIndex = 0;
      assert.equal(neu.test(s), oldRe.test(s));
      oldRe.lastIndex = 0; neu.lastIndex = 0;
    }
  }
});

test('the helper refuses a translation whose lookbehind lost the body\'s i flag, and a behind() without $', () => {
  const { guarded, behind, notBehind } = LB;
  assert.throws(() => guarded(/x/i, notBehind(/\bof $/, 4)), /same i flag/);
  assert.doesNotThrow(() => guarded(/x/i, behind(/[.!?]\s$/, 2)), 'punctuation needs no i');
  assert.throws(() => behind(/abc/, 3), /must end in \$/);
});

// ── 2. the shared split constants ────────────────────────────────────────────────────────────────────────────────────
const SPLITS: Array<[keyof LBModule, RegExp]> = [
  ['SPLIT_AFTER_DOT_BANG', /(?<=[.!])\s+/],
  ['SPLIT_AFTER_DOT_BANG_QUERY', /(?<=[.!?])\s+/],
  ['SPLIT_AFTER_DOT_BANG_QUERY_CAP', /(?<=[.!?])\s+(?=[A-Z])/],
  ['SPLIT_AFTER_DOT_BANG_QUERY_CAP_QUOTE', /(?<=[.!?])\s+(?=[A-Z"(])/],
  ['SPLIT_AFTER_DOT_BANG_QUERY_CAP_BRACKET', /(?<=[.!?])\s+(?=[A-Z"(\[])/],
  ['SPLIT_AFTER_DOT_BANG_QUERY_SEMI', /(?<=[.!?;])\s+/],
  ['SPLIT_AFTER_DOT_BANG_SEMI_CAP', /(?<=[.!;])\s+(?=[A-Z(])/],
  ['SPLIT_AFTER_DOT_SEMI', /(?<=[.;])\s+/],
  ['SPLIT_AFTER_DOT_SEMI_ONE_SPACE', /(?<=[.;])\s/],
  ['SPLIT_AFTER_DOT_SEMI_OR_CR', /(?<=[.;])\s+|\r/],
  ['SPLIT_AFTER_DOT', /(?<=\.)\s+/],
  ['SPLIT_AFTER_DOT_ANY_SPACE', /(?<=\.)\s*/],
  ['SPLIT_SENTENCES_NOT_ABBREVIATION', /(?<=[.!])(?<!\bvs\.)(?<!\be\.g\.)(?<!\bi\.e\.)\s+/],
  ['SPLIT_SENTENCES_NOT_ABBREVIATION_CAP', /(?<=[.!?])(?<!\bvs\.)(?<!\be\.g\.)(?<!\bi\.e\.)\s+(?=[A-Z"(])/],
];
for (const [name, oldRe] of SPLITS) {
  test(`${name} splits exactly as ${oldRe} did`, () => {
    const neu = LB[name] as RegExp;
    assert.equal(neu.source, oldRe.source);
    let differ = 0;
    for (const s of CORPUS) {
      assert.deepEqual(s.split(neu), s.split(oldRe), `${name} on ${JSON.stringify(s.slice(0, 160))}`);
      if (s.split(oldRe).length > 1) differ++;
    }
    assert.ok(differ > 0, `${name}: the corpus exercises it`);
  });
}

// ── 3. every matcher the app's modules build ─────────────────────────────────────────────────────────────────────────
// Three rewrites — CHOICE_MENU_BULLET, ENH_COUNT, the skill-check reader — are not "the old text + a test" (their
// lookbehind sat mid-regex), so their `source` is an equivalent pattern with other groups: section 4 holds each against
// the old regex itself instead.
const NOT_VERBATIM = [String.raw`\s*[\r\n]+\s*(?:[*•`, String.raw`(?<![\dd])(\d+)\s*\+\s*(?:(twice`, String.raw`\b(?:can\s+|must\s+|can\s+attempt\s+to\s+)(?:makes?`];
test('every matcher the modules build stands for its old regex, and agrees with it on the whole corpus', () => {
  const uniq = new Map<string, RegExp & { originalFlags: string }>();
  for (const m of SEEN) if (!NOT_VERBATIM.some(p => m.source.startsWith(p))) uniq.set(`${m.source}/${m.originalFlags}`, m);
  assert.ok(uniq.size >= 40, `the modules built ${uniq.size} matchers`);
  for (const [key, m] of uniq) {
    const oldRe = new RegExp(m.source, m.originalFlags);   // the pattern it stands for — lookbehind and all
    agreeOnCorpus(oldRe, m, key.slice(0, 90));
  }
});

// ── 4. the rewrites that are not "old pattern + test", and the per-call ones ─────────────────────────────────────────
const seen = (pred: (src: string) => boolean): RegExp => {
  const m = [...SEEN].find(x => pred(x.source));
  assert.ok(m, 'the module built it');
  return m!;
};

test('compilePcPower CHOICE_MENU_BULLET: the glyph after a line break, or right after a stop', () => {
  const oldRe = /\s*(?:[\r\n]+|(?<=[.:!]))\s*(?:[*•♦·•♦▪●]|-(?=[A-Z])|\?(?=\s*[A-Z]))\s*/;
  const neu = seen(s => s.startsWith(String.raw`\s*[\r\n]+\s*(?:[*•`));
  assert.ok(agreeOnCorpus(oldRe, neu, 'CHOICE_MENU_BULLET') > 0);
  for (const s of ['Head:• one. • two.\r♦ three.', 'a.-You b', 'x! ? You', 'a. * b', 'a.  -B', 'no bullets here']) agree(oldRe, neu, s, 'CHOICE_MENU_BULLET edge');
});

test('compileItemPower ENH_COUNT: the base number first (not after a digit or d), then the rest alone', () => {
  const src = read('packages/shared/src/combat/compileItemPower.ts');
  const ENH_THING = String.raw`the enhancement bonus of (?:this|the|that|your) [a-z'’-]+(?: [a-z'’-]+)?|(?:the|this|that|its|your)\s+(?:[a-z'’ -]{1,30}?\s+)?enhancement bonus|its enhancement bonus|this item'?s enhancement bonus`;
  assert.ok(src.includes(`const ENH_THING = String.raw\`${ENH_THING}\`;`), 'ENH_THING is the one compiled');
  const oldRe = new RegExp(String.raw`(?:(?<![\dd])(\d+)\s*\+\s*)?(?:(twice|two times|three times|four times|five times|ten times|half)\s+)?(?:${ENH_THING})(?:\s*\+\s*(\d+))?`, 'gi');
  const neu = seen(s => s.startsWith(String.raw`(?<![\dd])(\d+)\s*\+\s*(?:(twice`));
  assert.ok(agreeOnCorpus(oldRe, neu, 'ENH_COUNT') > 0);
  for (const s of ['1d10 + the weapon\'s enhancement bonus', 'D6 + 3 + your enhancement bonus + 2', '12+this item\'s enhancement bonus', 'x7 + its enhancement bonus', 'twice the enhancement bonus of this weapon + 1']) {
    agree(oldRe, neu, s, 'ENH_COUNT edge');
  }
  // the reader that carries it: a die's size is never the base ("1d10 + 1" had folded to "1d11")
  assert.equal(itemPower.substituteEnhancementCounts("1d10 + the weapon's enhancement bonus", 2), '1d10 + 2');
  assert.equal(itemPower.substituteEnhancementCounts("3 + the weapon's enhancement bonus", 2), '5');
});

test('effectText\'s skill-check reader: "succeeds on" is refused only right after "automatically"', () => {
  const neu = seen(s => s.startsWith(String.raw`\b(?:can\s+|must\s+|can\s+attempt\s+to\s+)(?:makes?|rolls?|requires?|with|succeeds?`)) as Seen;
  const body = (neu.alts[2] as [RegExp])[0].source;
  const skillAlt = body.slice(body.indexOf(String.raw`(?:DC\s+(\d+)\s+)?(`) + String.raw`(?:DC\s+(\d+)\s+)?(`.length, body.lastIndexOf(String.raw`)\s+check\b`));
  const oldRe = new RegExp(String.raw`\b(?:can\s+|must\s+|can\s+attempt\s+to\s+)?(?:makes?|rolls?|requires?|with|(?<!automatically\s)succeeds?\s+(?:on|at))\s+(?:a|an)\s+(?:DC\s+(\d+)\s+)?(${skillAlt})\s+check\b`, 'i');
  assert.ok(agreeOnCorpus(oldRe, neu, 'skill check') > 0);
  for (const s of ['It automatically succeeds on an Athletics check.', 'must succeed on a DC 20 Acrobatics check', 'Automatically  succeeds on an Endurance check', 'can attempt to make a Stealth check', 'you can roll a Perception check']) agree(oldRe, neu, s, 'skill check edge');
});

test('effectText\'s concealment reader: "invisibility" only right after "gain(s)" — lookaheads now, the same matches', () => {
  const src = read('packages/shared/src/combat/effectText.ts');
  const NEW_HEAD = String.raw`\b(?:gains?|(?:has|have|becomes?|is|are)(?!\s+invisibility))\s+(?:(partial|total|superior)\s+(?!invisibility))?(concealment|cover|invisible|invisibility|hidden|insubstantial)\b`;
  assert.ok(src.includes(`new RegExp(String.raw\`${NEW_HEAD}(?:\\s+(?:to|from|against)\\s+`), 'the reader uses this head');
  const OLD_HEAD = String.raw`\b(?:gains?|has|have|becomes?|is|are)\s+(?:(partial|total|superior)\s+)?(concealment|cover|invisible|(?<=\bgains?\s+)invisibility|hidden|insubstantial)\b`;
  const TAIL = String.raw`(?:\s+(?:to|from|against)\s+((?:the\s+|that\s+)?(?:target|triggering [a-z]+|enemy|it)))?((?:\s*(?:,|and|or)\s*(?:dazed|stunned|blinded|prone))*)`;
  const oldRe = new RegExp(OLD_HEAD + TAIL, 'i');
  const neu = new RegExp(NEW_HEAD + TAIL, 'i');
  assert.ok(agreeOnCorpus(oldRe, neu, 'concealment') > 0);
  for (const s of ['GAINS  invisibility', 'gain invisibility', 'has invisibility', 'becomes invisibility', 'gains partial  invisibility', 'is total concealment', 'gains superior cover to the target, and dazed', 'regains invisibility']) agree(oldRe, neu, s, 'concealment edge');
});

test('heroSetup TWO_HANDED: every two-handed word but a hand crossbow (copy pinned to the source)', () => {
  const src = read('packages/client/src/proving/heroSetup.ts');
  const NEW = `const TWO_HANDED = new LookbehindFree([
  [/greatsword|greataxe|maul|halberd|glaive|longspear|greatbow|longbow|shortbow/i],
  [/crossbow/i, notBehind(/\\bhand $/i, 6)],
  [/greatspear|falchion|fullblade|execution axe|mordenkrad|quarterstaff|\\bstaff\\b|scythe|bastard sword \\(two/i],
]);`;
  assert.ok(src.replace(/\r\n/g, '\n').includes(NEW), 'heroSetup builds TWO_HANDED exactly so');
  const { LookbehindFree, notBehind } = LB;
  const neu = new LookbehindFree([
    [/greatsword|greataxe|maul|halberd|glaive|longspear|greatbow|longbow|shortbow/i],
    [/crossbow/i, notBehind(/\bhand $/i, 6)],
    [/greatspear|falchion|fullblade|execution axe|mordenkrad|quarterstaff|\bstaff\b|scythe|bastard sword \(two/i],
  ]);
  const oldRe = /greatsword|greataxe|maul|halberd|glaive|longspear|greatbow|longbow|shortbow|(?<!\bhand )crossbow|greatspear|falchion|fullblade|execution axe|mordenkrad|quarterstaff|\bstaff\b|scythe|bastard sword \(two/i;
  assert.equal(neu.source, oldRe.source);
  agreeOnCorpus(oldRe, neu, 'TWO_HANDED');
  for (const s of ['Hand Crossbow', 'hand crossbow +2', 'Heavy Crossbow', 'superior crossbow', 'Quarterstaff', 'Staff of Defense', 'handcrossbow', 'Bastard Sword (two-handed)']) {
    assert.equal(neu.test(s), oldRe.test(s), s);
  }
});

test('the per-call matchers built from run-time pieces (compileMonster, effectText, items-1103, entryTextLinks) — copies pinned to the source', () => {
  const anchors: Array<[string, string]> = [
    ['packages/shared/src/combat/compileMonster.ts', "const re = guarded(new RegExp(String.raw`${subj}\\s+is\\s+destroyed\\s*\\.?`, 'i'), either(atStart, behind(/[.;]\\s*$/i, Infinity)));"],
    ['packages/shared/src/combat/effectText.ts', "const inBase = guarded(new RegExp(String.raw`\\b${amount}\\s+${noun}\\b`, 'i'), NOT_AFTER_ONGOING);"],
    ['packages/shared/src/combat/effectText.ts', 'const NOT_AFTER_ONGOING = notBehind(/\\bongoing\\s+$/i, Infinity);'],
    ['packages/shared/src/combat/readers/items-1103.ts', 'const NOT_AFTER_TERM = notBehind(/[\\d+\\]]$/i, 1);'],
    ['packages/shared/src/combat/readers/items-1103.ts', 'const NOT_AFTER_TOTAL_SUPERIOR = notBehind(/\\b(?:total|superior)\\s$/i, 10);'],
    ['packages/shared/src/combat/readers/items-1103.ts', "return replaceOnce(work, guarded(new RegExp(String.raw`\\b${was}\\b`, 'i'), NOT_AFTER_TOTAL_SUPERIOR), () => phrase.toLowerCase());"],
    ['packages/shared/src/combat/readers/items-1103.ts', 'const re = guarded(new RegExp(String.raw`\\b((?:\\d+d\\d+'],
    ['packages/client/src/utils/entryTextLinks.ts', "const pattern: RegExp = guarded(new RegExp(`(${alternation})(?![A-Za-z0-9])`, 'gi'), LINK_LEADING_BOUNDARY);"],
    ['packages/client/src/utils/entryTextLinks.ts', "const LINK_LEADING_BOUNDARY = notBehind(/[A-Za-z0-9'’]$/i, 1);"],
  ];
  for (const [file, text] of anchors) assert.ok(read(file).includes(text), `${file} holds: ${text.slice(0, 80)}`);
  const { guarded, behind, notBehind, either, atStart } = LB;

  // compileMonster: "<the creature> is destroyed" at the start or after a stop
  const subj = String.raw`(?:(?:the|this)\s+(?:[a-z' -]+\s+)?(?:troll|creature)|it|troll)`;
  agreeOnCorpus(new RegExp(String.raw`(?:^|(?<=[.;]\s*))${subj}\s+is\s+destroyed\s*\.?`, 'i'),
    guarded(new RegExp(String.raw`${subj}\s+is\s+destroyed\s*\.?`, 'i'), either(atStart, behind(/[.;]\s*$/i, Infinity))), 'destroyed');
  // effectText: an amount that is not an ongoing one
  for (const [amount, noun] of [['5', 'fire damage'], ['2\\s*\\+\\s*Charisma modifier', 'cold and necrotic damage'], ['\\d+', 'damage']]) {
    agreeOnCorpus(new RegExp(String.raw`(?<!\bongoing\s+)\b${amount}\s+${noun}\b`, 'i'),
      guarded(new RegExp(String.raw`\b${amount}\s+${noun}\b`, 'i'), notBehind(/\bongoing\s+$/i, Infinity)), `inBase ${amount}`);
  }
  // items-1103: a damage term not inside another, a condition word not qualified
  for (const extra of [true, false]) for (const typed of ['fire', '']) {
    const tail = String.raw`((?:\d+d\d+|\d+\[W\]|\d+)(?:\s*\+\s*\d+)?)\s+(${extra ? 'extra\\s+' : '(?:extra\\s+)?'}${typed ? `${typed}\\s+` : '(?:[a-z]+\\s+)?'}damage)\b`;
    agreeOnCorpus(new RegExp(String.raw`(?<![\d+\]])\b${tail}`, 'i'), guarded(new RegExp(String.raw`\b${tail}`, 'i'), notBehind(/[\d+\]]$/i, 1)), `damage term ${extra} ${typed}`);
  }
  for (const was of ['immobilized', 'concealment', 'dazed']) {
    agreeOnCorpus(new RegExp(String.raw`(?<!\b(?:total|superior)\s)\b${was}\b`, 'i'), guarded(new RegExp(String.raw`\b${was}\b`, 'i'), notBehind(/\b(?:total|superior)\s$/i, 10)), `condition ${was}`);
  }
  // entryTextLinks: a phrase that starts after no letter, digit or apostrophe
  const alternation = ['fey panther', 'panther', 'owlbear', 'young owlbear', 'blink dog', 'dog'].join('|');
  agreeOnCorpus(new RegExp(`(?<![A-Za-z0-9'’])(${alternation})(?![A-Za-z0-9])`, 'gi'),
    guarded(new RegExp(`(${alternation})(?![A-Za-z0-9])`, 'gi'), notBehind(/[A-Za-z0-9'’]$/i, 1)), 'entry links');
});

test('the client\'s own matchers: companion bullets, the item statblock breaks, the power-card sentence split', async () => {
  const before = SEEN.size;
  const statblock = await import('../../packages/client/src/utils/itemStatblockBreak.ts');
  await import('../../packages/client/src/utils/companionBlock.ts');
  // (client modules import the shared module through its dist — a second copy, registering into the same set)
  assert.ok(SEEN.size > before, 'the client modules built their matchers');
  const labels = statblock.STATBLOCK_LABELS.join('|');
  const pairs: Array<[RegExp, string]> = [
    [new RegExp(`(?!^)(?<=[^\\n])((?:${labels}):\\s)`, 'g'), 'LABEL_BREAK_RE'],
    [/(?<=\w)((?:Superior|Simple|Military|Improvised)\s+(?:one|two)-handed\s+(?:melee|ranged)\s+weapon)/g, 'CATEGORY_PHRASE_RE'],
    [new RegExp('[\\u2726\\u25c6\\u2666]|(?<=\\s)F(?=\\s)', 'g'), 'companion BULLET'],
  ];
  for (const [oldRe, label] of pairs) {
    const neu = [...SEEN].find(m => m.source === oldRe.source && m.originalFlags === oldRe.flags);
    assert.ok(neu, `${label} was built and stands for ${oldRe}`);
    agreeOnCorpus(oldRe, neu!, label);
  }
  for (const s of ['Drow Long KnifeMilitary one-handed melee weaponCost: 15 gpDamage: 1d8Proficient: +3', 'Cost: 5 gp\nDamage: 1d6Weight: 2 lb.']) {
    assert.equal(statblock.breakItemStatblock('Full Text', s), s.replace(pairs[1][0], '\n$1').replace(pairs[0][0], '\n$1'));
  }
});

test('no regex lookbehind is left in the client\'s source or the shared source it bundles (comments aside)', () => {
  const offenders: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(new URL(rel, ROOT), { withFileTypes: true })) {
      const p = `${rel}${e.name}`;
      if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules' && e.name !== 'dist') walk(`${p}/`); continue; }
      if (!/\.(ts|vue|js|mjs)$/.test(e.name)) continue;
      const lines = read(p).split(/\r?\n/);
      lines.forEach((l, i) => {
        const code = l.replace(/^\s*(\/\/|\*|\/\*\*).*$/, '').replace(/\/\/ .*$/, '');
        if (code.includes('(?<=') || code.includes('(?<!')) offenders.push(`${p}:${i + 1}`);
      });
    }
  };
  walk('packages/client/src/');
  walk('packages/shared/src/');
  assert.deepEqual(offenders, []);
  // the build check is wired after the client build, and before the deploy's asset merge
  const verify = read('scripts/verify-all.mjs');
  assert.ok(verify.indexOf("cmd: 'node scripts/check-no-lookbehind.mjs'") > verify.indexOf("cmd: 'npm run build:client'"));
  assert.match(JSON.parse(read('package.json')).scripts['deploy:hosting'], /npm run build:client && node scripts\/check-no-lookbehind\.mjs && /);
  assert.match(read('packages/client/vite.config.ts'), /cssTarget: \[[^\]]*'safari15'/);
});
