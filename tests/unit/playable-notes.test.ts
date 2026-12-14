// Playable notes, steps 2–3 (plans/proving-grounds/PLAYABLE-NOTES-PLAN.md): the Not-automated panel's feed (the
// engine's NotAutomated event, with the targets of the PowerUsed before it) and the host's rule for a seat's
// by-hand ApplyEffect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { usePlayableNotes } from '../../packages/client/src/composables/usePlayableNotes.ts';

type Cb = (events: Array<{ body: Record<string, unknown> }>, v: unknown) => void;
const view = {
  combatants: [
    { id: 'hero', name: 'Hero', side: 'party', kind: 'pc', wound: 'healthy' },
    { id: 'ally', name: 'Ally', side: 'party', kind: 'pc', wound: 'healthy' },
    { id: 'foe', name: 'Orc Raider', side: 'enemy', kind: 'monster', wound: 'healthy' },
    { id: 'gone', name: 'Dead Orc', side: 'enemy', kind: 'monster', wound: 'dead' },
  ],
};
function feed() {
  let cb: Cb | null = null;
  const notes = usePlayableNotes({
    onEvents: ((fn: Cb) => { cb = fn; return () => { cb = null; }; }) as never,
    mine: () => new Set(['hero']),
  });
  const push = (...bodies: Array<Record<string, unknown>>) => cb!(bodies.map(body => ({ body })), view);
  return { ...notes, push };
}
const used = { type: 'PowerUsed', combatantId: 'hero', powerId: 'p1', powerName: 'Test Power', targetIds: ['foe'] };
const noted = (text: string, combatantId = 'hero') => ({ type: 'NotAutomated', combatantId, powerId: 'p1', text, where: 'effect' });

test('a noted line of my own power arrives with its offers and the power\'s targets', () => {
  const f = feed();
  f.push(used, noted('If the target is bloodied, it is dazed (save ends).'));
  assert.equal(f.notes.value.length, 1);
  const [n] = f.notes.value;
  assert.equal(n.powerName, 'Test Power');
  assert.deepEqual(n.targetIds, ['foe']);
  assert.deepEqual(n.offers.map(o => o.label), ['Dazed (save ends)']);
  // The target the line names comes first; the dead are not offered.
  const r = f.recipients(n, n.offers[0], view as never);
  assert.deepEqual(r.map(x => `${x.id}${x.suggested ? '*' : ''}`), ['foe*', 'hero', 'ally']);
  assert.deepEqual(f.command(n, n.offers[0], 'foe', null, false),
    { type: 'ApplyEffect', actorId: 'hero', targetId: 'foe', effect: n.offers[0].effect, sourceId: 'hero', label: 'by hand: Test Power' });
  assert.equal((f.command(n, n.offers[0], 'foe', null, true) as { actorId: string }).actorId, 'host', 'the DM applies as the host');
});

test('someone else\'s line is not mine to apply; the same line again replaces its older copy', () => {
  const f = feed();
  f.push(noted('The target is slowed until the end of your next turn.', 'foe'));
  assert.equal(f.notes.value.length, 0);
  f.push(used, noted('you are dazed'), used, noted('you are dazed'));
  assert.equal(f.notes.value.length, 1);
  assert.equal(f.notes.value[0].offers[0].needsClock, true);
  f.dismiss(f.notes.value[0].useKey);
  assert.equal(f.notes.value.length, 0);
});

test('a line with no offer still arrives (the panel\'s manual controls are its floor)', () => {
  const f = feed();
  f.push(used, noted('You and the target exchange spaces'));
  assert.equal(f.notes.value.length, 1);
  assert.deepEqual(f.notes.value[0].offers, []);
});

test('the host lets a seat apply by hand to itself, its own power\'s targets, or a helpful effect on its side', () => {
  const host = readFileSync(new URL('../../packages/client/src/composables/useEncounterHost.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const gate = host.match(/function seatMayIssue\([\s\S]*?\n {2}\}\n/)![0];
  assert.match(gate, /cmd\.label\?\.startsWith\('by hand'\) && isHandyEffect\(cmd\.effect\) && \(cmd\.sourceId == null \|\| cmd\.sourceId === c\.id\)/);
  assert.match(gate, /t\.id === c\.id \|\| targeted \|\| \(t\.side === c\.side && isHelpfulEffect\(cmd\.effect\)\)/);
  // The targets are the host's own record of the seat's recent uses, fed from every executed command.
  assert.match(host, /pending\.push\(\.\.\.res\.events\);\n\s*noteRecentTargets\(res\.events\);/);
});

test('"By hand…" opens the manual floor with no line, once per creature', () => {
  const f = feed();
  f.openManual('hero', 'Hero');
  f.openManual('hero', 'Hero');
  assert.equal(f.notes.value.length, 1);
  assert.deepEqual({ text: f.notes.value[0].text, offers: f.notes.value[0].offers }, { text: '', offers: [] });
});

test('a surge spent by hand in combat goes out as "by hand" (a guest seat\'s host refuses a rest mid-fight)', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const arm = page.match(/case 'spendSurge': \{[\s\S]*?break;\n\s*\}/)![0];
  assert.match(arm, /phase === 'combat' \|\| phase === 'surprise'\n\s*\? \{ type: 'ApplyEffect', actorId: me\.id, targetId: me\.id, effect: \{ kind: 'heal', surge: true \}, label: 'by hand: a healing surge' \}/);
  assert.match(arm, /label: 'rest' \}/, 'between fights it is still a rest');
});

test('end to end on the real engine: an attack card\'s noted line reaches the panel aimed at the creature it hit', async () => {
  const { encounter, runner, pc, monster, power } = await import('../../packages/shared/tests/combat/harness.ts');
  const strike = power({
    id: 'strike', name: 'Test Strike', attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
    notAutomated: ['If the target is bloodied, it is dazed (save ends).'],
  });
  const r = runner(encounter({
    combatants: [
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, powers: [strike] }),
      monster('foe', { initiativeBonus: 10, pos: { x: 4, y: 3, elev: 0 } }),
    ],
  }));
  r.start();
  r.d20(15);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'strike', targetIds: ['foe'] });
  let cb: Cb | null = null;
  const f = usePlayableNotes({ onEvents: ((fn: Cb) => { cb = fn; return () => {}; }) as never, mine: () => new Set(['hero']) });
  const partyView = { combatants: Object.values(r.state.combatants).map(c => ({ id: c.id, name: c.name, side: c.side, kind: c.kind, wound: 'healthy' })) };
  cb!(events as never, partyView);
  assert.equal(f.notes.value.length, 1, 'the line arrives once, after the attack');
  const [n] = f.notes.value;
  assert.equal(n.powerName, 'Test Strike');
  assert.deepEqual(n.targetIds, ['foe'], 'the use\'s own target, from the PowerUsed before the line');
  assert.equal(f.recipients(n, n.offers[0], partyView as never)[0].id, 'foe', 'the offer is aimed at the creature the power hit');
  // …and the command that offer makes lands on the real engine.
  r.do(f.command(n, n.offers[0], 'foe', null, false));
  assert.equal(r.at('foe').conditions.find(c => c.kind === 'dazed')?.duration.kind, 'saveEnds');
});

test('a sentence split from the one before it joins it when the two read whole', () => {
  const f = feed();
  f.push(used, noted('You or one ally within 5 squares of you gains resistance to all damage until the end of your next turn'), noted('The resistance equals your Constitution modifier'));
  assert.equal(f.notes.value.length, 1);
  assert.deepEqual(f.notes.value[0].offers.map(o => `${o.to}: ${o.label}`), ['ally: Resist Con mod all (until the end of your next turn)']);
  // Two lines that read no better together stay two.
  f.push(used, noted('You and the target exchange spaces'), noted('You cannot use this power again this encounter'));
  assert.equal(f.notes.value.length, 3);
});

test('one entry per use: a card\'s seven noted lines take one slot, and the panel keeps the last four uses', () => {
  const f = feed();
  f.push(used, ...['You and the target exchange spaces', 'The target is free to target a different creature with the attack', 'to the next creature that attacks it', 'during this forced movement', 'You can move through an enemy\'s space during the shift', 'you can\'t end there', 'on its turns'].map(t => noted(t)));
  assert.equal(new Set(f.notes.value.map(n => n.useKey)).size, 1, 'one use');
  assert.equal(f.notes.value.length, 7);
  assert.deepEqual(f.notes.value.slice(0, 2).map(n => n.text), ['You and the target exchange spaces', 'The target is free to target a different creature with the attack'], 'in reading order');
  for (let i = 0; i < 4; i++) f.push(used, noted(`If the target is bloodied, it is dazed (save ends) ${i}.`));
  assert.equal(new Set(f.notes.value.map(n => n.useKey)).size, 4, 'the last four uses');
  assert.ok(!f.notes.value.some(n => n.text === 'You and the target exchange spaces'), 'the oldest use left whole');
  f.dismiss(f.notes.value[0].useKey);
  assert.equal(new Set(f.notes.value.map(n => n.useKey)).size, 3, 'a dismissal takes the whole use');
});

test('a line with no play effect (a rule the engine enforces, a form the delve does not model) never reaches the panel', () => {
  const f = feed();
  f.push(used, noted("While you are in beast form, you can't use weapon or implement attack powers that lack the beast form keyword"), noted('The beast form is your size, resembles a natural beast or a fey beast'), noted('If the target is bloodied, it is dazed (save ends).'));
  assert.deepEqual(f.notes.value.map(n => n.text), ['If the target is bloodied, it is dazed (save ends).']);
});
