import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, pc, monster, runner } from './harness.js';
import type { EncounterSetup, TriggerDef } from '../../src/combat/types.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/pass44-death-boneshard.json', import.meta.url), 'utf8'));
function model() { return parseCompendiumMonster(fixture.source)!; }
function fight(customize?: (setup: EncounterSetup) => void) {
  const bones = monsterSetupFrom(model(), { id: 'bones', pos: { x: 5, y: 3, elev: 0 } });
  bones.initiativeBonus = 20;
  const setup: EncounterSetup = { seed: 42, battlefield: arena(20,20), options: { mode:'delve', exploration:false, autoPlayerReactions:true, autoRolls:{initiative:false} }, combatants: [
    pc('hero', { initiativeBonus:30, maxHp:1000, pos:{x:3,y:3,elev:0} }), bones,
    monster('sentinel', { initiativeBonus:0, pos:{x:17,y:17,elev:0} }),
  ] };
  customize?.(setup);
  const r=runner(createEncounter(structuredClone(setup))); r.start();
  function damage(amount:number) {
    r.d20(15,15,15,15); r.die(6,2,3,2,3,2,3,2,3);
    return r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'bones',effect:{kind:'damage',damage:{flat:amount,type:[]}}});
  }
  function replay() { const x=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(x.rejected,[]);assert.deepEqual(x.state,r.state); }
  return {r,setup,damage,replay};
}
function burstCount(f:ReturnType<typeof fight>) { return f.r.log.filter(e=>e.body.type==='AttackResolved'&&e.body.attackerId==='bones').length; }
function fired(f:ReturnType<typeof fight>) { return f.r.log.flatMap(e=>e.body.type==='TriggerFired'&&e.body.label==='Boneshard Burst'?[e.body.when]:[]); }

test('death lane: canonical compound trigger preserves both heads and printed immediate reaction cost',()=>{
  const m=model(),raw=m.powers.find(p=>p.name==='Boneshard Burst')!;
  assert.match(raw.triggerCondition!,/first bloodied and again when .*reduced to 0 hit points/i);
  const ps=compileMonster(m).powers.filter(p=>p.name==='Boneshard Burst');
  assert.deepEqual(ps.map(p=>p.trigger?.when),['firstBloodied','drops']);
  assert.ok(ps.every(p=>p.trigger?.actionCost==='immediateReaction'));
});

test('death lane: surviving first bloodied triggers one real burst and spends the immediate',()=>{
  const f=fight(); f.damage(40); assert.equal(f.r.at('bones').hp,37);assert.equal(burstCount(f),1);
  assert.deepEqual(fired(f),['firstBloodied']);assert.equal(f.r.at('hero').hp,992);
  assert.equal(f.r.at('bones').actions.immediateUsedRound,f.r.state.round);f.replay();
});

test('death lane: death after first bloodied and refreshed immediate makes the second real burst',()=>{
  const f=fight();f.damage(40);f.r.endTurn();f.r.untilTurn('hero');f.damage(40);
  assert.equal(f.r.at('bones').status.dead,true);assert.equal(burstCount(f),2);
  assert.deepEqual(fired(f),['firstBloodied','drops']);assert.equal(f.r.at('hero').hp,984);f.replay();
});

test('death lane: lethal hit without prior bloodied fires only the explicit death burst',()=>{
  const f=fight();const events=f.damage(100);assert.equal(burstCount(f),1);assert.deepEqual(fired(f),['drops']);
  assert.equal(f.r.at('hero').hp,992);assert.equal(f.r.at('bones').status.dead,true);
  assert.equal(events.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,1);f.replay();
});

test('death lane: repeated below-bloodied damage and corpse damage do not repeat either burst',()=>{
  const f=fight();f.damage(40);f.r.endTurn();f.r.untilTurn('hero');f.damage(1);assert.equal(burstCount(f),1);
  f.damage(40);f.damage(40);assert.equal(burstCount(f),2);
  assert.equal(f.r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,1);f.replay();
});

test('death lane: death does not grant a second immediate in the same round',()=>{
  const f=fight();f.damage(40);f.damage(40);assert.equal(burstCount(f),1);assert.equal(f.r.at('bones').status.dead,true);f.replay();
});

test('death lane: printed immediate cannot be converted to a free action on its own turn',()=>{
  const f=fight();f.r.untilTurn('bones');f.damage(100);assert.equal(burstCount(f),0);assert.equal(f.r.at('bones').status.dead,true);f.replay();
});

test('death lane: ordinary dead-owner free/no-action damage reactions remain suppressed',()=>{
  const f=fight();
  const extra:TriggerDef[]=(['free','none'] as const).map(actionCost=>({when:'takesDamage',who:'self',actionCost,auto:true,label:`not death ${actionCost}`,then:{effects:[{kind:'heal',amount:10,who:'self'}]}}));
  // Setups carry this negative control so replay exercises the same setup.
  const setup=structuredClone(f.setup);const bones=setup.combatants.find(c=>c.id==='bones')!;assert.equal(bones.kind,'monster');if(bones.kind!=='monster')throw Error('fixture');bones.passives={...bones.passives,triggers:extra};
  // Test the existing minion lethal path so it does not use the ordinary pre-death takesDamage phase.
  if(bones.kind==='monster'){bones.groupRole='minion';bones.maxHp=1;}
  const r=runner(createEncounter(setup));r.start();r.d20(15);r.die(6,2,3);
  r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'bones',effect:{kind:'damage',damage:{flat:100,type:[]}}});
  assert.equal(r.at('bones').status.dead,true);
  assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label.startsWith('not death')).length,0);
  assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('death lane: unsupported compound qualifiers fail visibly rather than losing their suffix',()=>{
  const m=model();m.powers.find(p=>p.name==='Boneshard Burst')!.triggerCondition+=' while adjacent to an ally';
  const compiled=compileMonster(m),ps=compiled.powers.filter(p=>p.name==='Boneshard Burst');
  assert.ok(ps.every(p=>!p.trigger),'unrepresented qualifier must not grant unconditional bursts');
  assert.ok(compiled.coverage.misses.some(n=>n.power==='Boneshard Burst'&&/trigger/i.test(n.text)));
});

// 0.8.330: a free or no-action death burst is made at its printed cost — no immediate action is spent (it was refused
// with a note before this release).
for (const cost of ['free','none'] as const) test(`death lane: a ${cost} death action is made at its printed cost, spending no immediate (0.8.330)`,()=>{
  const f=fight(setup=>{const b=setup.combatants.find(c=>c.id==='bones')!;for(const p of b.powers??[])if(p.trigger){p.trigger.actionCost=cost;if(p.trigger.then.power)p.trigger.then.power.action=cost;}});
  const before=f.r.at('bones').actions.immediateUsedRound;const events=f.damage(100);assert.equal(burstCount(f),1);
  assert.ok(!events.some(e=>e.body.type==='NotAutomated'));
  assert.equal(f.r.at('bones').actions.immediateUsedRound,before);
  assert.equal(f.r.at('bones').status.dead,true);f.replay();
});

test('death lane: player-controlled monster terminal choice is explicitly deferred',()=>{
  const f=fight(setup=>{setup.combatants.find(c=>c.id==='bones')!.controller='player:test';});
  const events=f.damage(100);assert.equal(burstCount(f),0);
  // 0.8.330: the note names the reason.
  assert.ok(events.some(e=>e.body.type==='NotAutomated'&&/not automated — .*seat's creature/.test(e.body.text)));f.replay();
});

// 0.8.330: a living hero's retaliation no longer holds the burst back. It answers the burst; what it aims at the corpse
// does nothing (no second death, no healing back), and the dead owner's own hit trigger still never fires.
test('death lane: retaliation hooks answer the burst without reviving or re-killing the owner (0.8.330)',()=>{
  const f=fight(setup=>{
    const h=setup.combatants.find(c=>c.id==='hero')!;
    if(h.kind!=='pc')throw Error('fixture');
    h.triggers=[{when:'takesDamage',who:'self',actionCost:'none',auto:true,label:'retaliation probe',then:{effects:[{kind:'damage',damage:{flat:20,type:[]}},{kind:'heal',amount:20,who:'target'}]}}];
    const b=setup.combatants.find(c=>c.id==='bones')!;
    if(b.kind!=='monster')throw Error('fixture');
    b.passives={...b.passives,triggers:[...(b.passives?.triggers??[]),{when:'hit',who:'self',actionCost:'none',auto:true,label:'ordinary owner hit probe',then:{effects:[{kind:'heal',amount:20,who:'self'}]}}]};
  });
  const events=f.damage(100);assert.equal(burstCount(f),1);assert.equal(f.r.at('hero').hp,992);assert.ok(!events.some(e=>e.body.type==='NotAutomated'));assert.equal(f.r.at('bones').hp,-23);assert.equal(f.r.at('bones').status.dead,true);
  assert.equal(f.r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,1);
  assert.equal(f.r.log.filter(e=>e.body.type==='Healed'&&e.body.combatantId==='bones').length,0);
  assert.equal(f.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='ordinary owner hit probe').length,0);
  assert.equal(f.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='retaliation probe').length,1);f.replay();
});

const shield:TriggerDef={when:'hit',who:'enemy',actionCost:'immediateInterrupt',label:'Shield',then:{effects:[{kind:'defenseBonus',value:4,which:['ac','ref'],duration:'eont',who:'self'}]}};
function manualDefender(setup:EncounterSetup) {
  setup.options={...setup.options,autoPlayerReactions:false};
  const h=setup.combatants.find(c=>c.id==='hero')!;if(h.kind!=='pc')throw Error('fixture');
  h.controller='player:test';h.triggers=[shield];h.pos={x:4,y:3,elev:0};h.defenses={ac:15,fort:15,ref:15,will:15};
}

test('death lane: manual defender mode permits terminal burst but own-turn Shield remains unavailable',()=>{
  // The hero is the active creature: manual mode does not suppress the burst,
  // but Shield is an immediate and cannot be used on the defender's own turn.
  const f=fight(manualDefender);const events=f.damage(100);
  assert.equal(burstCount(f),1);assert.deepEqual(fired(f),['drops']);assert.equal(f.r.at('hero').hp,992);
  assert.equal(f.r.at('bones').actions.immediateUsedRound,f.r.state.round);
  assert.equal(f.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='Shield').length,0);
  assert.ok(!events.some(e=>e.body.type==='NotAutomated'&&/terminal|continuation/.test(e.body.text)));
  assert.equal(f.r.state.pendingDecisions.length,0);assert.equal(f.r.state.suspended,null);
  assert.equal(f.r.at('bones').status.dead,true);f.replay();
});

test('death lane: living defender Shield control opens, serializes and resumes its choice',()=>{
  const f=fight(manualDefender);f.r.untilTurn('bones');f.r.d20(8);
  const id=f.r.at('bones').powers.find(p=>p.def.name==='Scimitar')!.def.id;
  f.r.do({type:'Attack',actorId:'bones',powerId:id,targetIds:['hero']});
  const choice=f.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='hero');assert.ok(choice);
  assert.equal(f.r.at('hero').hp,1000);assert.ok(f.r.state.suspended);
  f.r.state=JSON.parse(JSON.stringify(f.r.state));
  f.r.do({type:'Interrupt',actorId:'hero',decisionId:choice.id,powerId:'Shield'});
  assert.equal(f.r.state.suspended,null);assert.equal(f.r.state.pendingDecisions.length,0);assert.equal(f.r.at('hero').hp,1000);f.replay();
});

// 0.8.330: an automatic defender hook no longer holds the burst back. A basic attack aimed back at the dropped owner is
// not made (nor paid for); an effect of the defender's own still is.
for (const payload of ['nestedPower','choiceEffect'] as const) test(`death lane: automatic defender ${payload} hook answers the burst; nothing is aimed at the dropped owner (0.8.330)`,()=>{
  const f=fight(setup=>{const h=setup.combatants.find(c=>c.id==='hero')!;if(h.kind!=='pc')throw Error('fixture');
    h.triggers=[{when:'takesDamage',who:'self',actionCost:'none',auto:true,label:'Defender continuation',then:payload==='nestedPower'?{usePower:'$mba'}:{effects:[{kind:'save',against:'any',who:'self'}]}}];
  });
  const events=f.damage(100);
  assert.equal(burstCount(f),1);assert.deepEqual(fired(f),['drops']);assert.equal(f.r.at('hero').hp,992);
  assert.equal(f.r.at('bones').actions.immediateUsedRound,f.r.state.round);
  assert.ok(!events.some(e=>e.body.type==='NotAutomated'));
  assert.equal(f.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='Defender continuation').length,payload==='nestedPower'?0:1);
  if(payload==='nestedPower')assert.ok(events.some(e=>e.body.type==='Note'&&/Defender continuation: not taken — .* has already dropped/.test(e.body.text)));
  assert.equal(f.r.state.pendingDecisions.length,0);assert.equal(f.r.state.suspended,null);f.replay();
});

test('death lane: supported terminal burst cannot enable ordinary owner hit healing',()=>{
  const f=fight(setup=>{const b=setup.combatants.find(c=>c.id==='bones')!;if(b.kind!=='monster')throw Error('fixture');
    b.passives={...b.passives,triggers:[{when:'hit',who:'self',actionCost:'none',auto:true,label:'ordinary owner healing',then:{effects:[{kind:'heal',amount:100,who:'self'}]}}]};
  });
  f.damage(100);assert.equal(burstCount(f),1);assert.equal(f.r.at('bones').hp,-23);assert.equal(f.r.at('bones').status.dead,true);
  assert.equal(f.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='ordinary owner healing').length,0);f.replay();
});
