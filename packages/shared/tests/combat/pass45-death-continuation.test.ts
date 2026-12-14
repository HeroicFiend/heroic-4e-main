import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,mba} from './harness.js';
import type {EncounterSetup,TriggerDef} from '../../src/combat/types.js';
const source=JSON.parse(fs.readFileSync(new URL('./fixtures/pass44-death-boneshard.json',import.meta.url),'utf8')).source;
const shield:TriggerDef={when:'hit',who:'enemy',actionCost:'immediateInterrupt',label:'pass45 Shield',then:{effects:[{kind:'defenseBonus',value:4,which:['ac','ref'],duration:'eont',who:'self'}]}};
function fight(attack=false, customize?: (setup:EncounterSetup)=>void, kill=true){
 const bones=monsterSetupFrom(parseCompendiumMonster(source)!,{id:'bones',pos:{x:4,y:3,elev:0}});bones.initiativeBonus=0;
 const lethal=mba(30,'100',{id:'pass45-lethal',effect:[{kind:'heal',tempHp:7,who:'self'}]});
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:false},combatants:[pc('hero',{controller:'player:test',initiativeBonus:10,pos:{x:3,y:3,elev:0},maxHp:100,defenses:{ac:15,ref:15,fort:15,will:15},triggers:[shield],powers:[]}),pc('killer',{initiativeBonus:30,pos:{x:5,y:3,elev:0},maxHp:100,powers:[lethal]}),bones]};
 customize?.(setup);
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(...(attack?[10,8,15]:[8,15]));r.die(6,2,3);
 if(kill)r.do(attack?{type:'Attack',actorId:'killer',powerId:lethal.id,targetIds:['bones']}:{type:'ApplyEffect',actorId:'host',sourceId:'killer',targetId:'bones',effect:{kind:'damage',damage:{flat:100,type:[]}}});
 return {r,setup};
}
for(const attack of [false,true])for(const accept of [false,true])test(`pass45 death: ${attack?'lethal attack parent':'direct damage'} / Shield ${accept?'accept':'decline'} persists`,()=>{
 const {r,setup}=fight(attack);const d=r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='hero');assert.ok(d,'terminal burst must offer Shield');
 assert.equal(r.at('bones').status.dead,true);assert.equal(r.at('hero').hp,100);assert.notEqual(r.state.phase,'ended');assert.ok(r.state.suspended);
 if(attack)assert.equal(r.at('killer').tempHp,0,'parent effect waits for death response');
 r.state=JSON.parse(JSON.stringify(r.state));
 r.do(accept?{type:'Interrupt',actorId:'hero',decisionId:d.id,powerId:'pass45 Shield'}:{type:'DeclineReaction',actorId:'hero',decisionId:d.id});
 assert.equal(r.at('hero').hp,accept?100:92);assert.equal(r.state.suspended,null);assert.equal(r.state.pendingDecisions.length,0);
 assert.equal(r.log.filter(e=>e.body.type==='AttackResolved'&&e.body.attackerId==='bones').length,2);
 assert.equal(r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,1);
 if(attack)assert.equal(r.at('killer').tempHp,7);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: living damage/death observers survive; corpse cannot act or heal after JSON reload',()=>{
 const {r,setup}=fight(true,setup=>{const killer=setup.combatants.find(c=>c.id==='killer')!;if(killer.kind!=='pc')throw Error('fixture');
 killer.triggers=[{when:'selfKills',who:'self',actionCost:'none',auto:true,label:'pass45 living kill observer',then:{effects:[{kind:'heal',tempHp:3,who:'self'}]}},
 {when:'takesDamage',who:'self',actionCost:'none',auto:true,label:'pass45 living damage observer',then:{effects:[{kind:'heal',amount:1,who:'self'}]}}];});
 const d=r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='hero');assert.ok(d);
 assert.equal(r.at('killer').tempHp,3);const hp=r.at('bones').hp;
 r.state=JSON.parse(JSON.stringify(r.state));
 assert.equal(r.tryDo({type:'ApplyEffect',actorId:'host',sourceId:'killer',targetId:'bones',effect:{kind:'heal',amount:200}}).legality.legal,false);
 assert.equal(r.at('bones').hp,hp);
 const ordinary=r.at('bones').powers.find(p=>p.def.name==='Scimitar')!.def.id;
 assert.equal(r.tryDo({type:'Attack',actorId:'bones',powerId:ordinary,targetIds:['hero']}).legality.legal,false);
 r.do({type:'DeclineReaction',actorId:'hero',decisionId:d.id});
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass45 living kill observer').length,1);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass45 living damage observer').length,1);
 assert.equal(r.log.filter(e=>e.body.type==='TempHpGranted'&&e.body.amount===7).length,1);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: a second defender window preserves first target damage exactly once',()=>{
 const {r,setup}=fight(false,setup=>{const k=setup.combatants.find(c=>c.id==='killer')!;if(k.kind!=='pc')throw Error('fixture');k.initiativeBonus=-10;k.controller='player:second';k.triggers=[{...shield,label:'pass45 second Shield'}];
 // A distant third actor supplies the active turn; both defenders can react.
 setup.combatants.push(pc('turn',{initiativeBonus:40,pos:{x:11,y:11,elev:0},powers:[]}));});
 let d=r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(d);r.state=JSON.parse(JSON.stringify(r.state));
 r.do({type:'DeclineReaction',actorId:d.forId,decisionId:d.id});
 // The second attack may naturally miss; force its window via fixture defenses.
 const second=r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(second);
 if(second){r.state=JSON.parse(JSON.stringify(r.state));r.do({type:'DeclineReaction',actorId:second.forId,decisionId:second.id});}
 assert.equal(r.log.filter(e=>e.body.type==='AttackResolved'&&e.body.attackerId==='bones'&&e.body.targetId==='hero').length,1);
 assert.equal(r.state.suspended,null);assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: synchronous burst cannot clear encounter before the outer attack tail',()=>{
 const {r,setup}=fight(true,s=>{const h=s.combatants.find(c=>c.id==='hero')!;if(h.kind==='pc')h.triggers=[];});
 const tail=r.log.findIndex(e=>e.body.type==='TempHpGranted'&&e.body.amount===7);
 const clear=r.log.findIndex(e=>e.body.type==='EncounterCleared');assert.ok(tail>=0);assert.ok(clear>tail,'clear must follow completed outer effect');
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: lethal pending OA on Boneshard own turn cannot grant an immediate',()=>{
 const {r,setup}=fight(false,s=>{const k=s.combatants.find(c=>c.id==='killer')!;k.controller='player:killer';const h=s.combatants.find(c=>c.id==='hero')!;h.pos={x:11,y:11,elev:0};},false);
 r.untilTurn('bones');r.do({type:'Move',actorId:'bones',mode:'walk',path:[{x:4,y:4},{x:4,y:5}]});
 const d=r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack');assert.ok(d);r.state=JSON.parse(JSON.stringify(r.state));
 r.do({type:'TakeOA',actorId:d.forId,decisionId:d.id});
 assert.equal(r.at('bones').status.dead,true);assert.equal(r.state.suspended,null);
 assert.equal(r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,1);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.ownerId==='bones'&&e.body.when==='drops').length,0);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: ongoing death on own turn cannot spend an immediate or leave terminal work',()=>{
 const {r,setup}=fight(false,undefined,false);
 r.do({type:'ApplyEffect',actorId:'host',sourceId:'killer',targetId:'bones',effect:{kind:'ongoing',amount:100,type:'fire'}});
 r.untilTurn('bones');
 assert.equal(r.at('bones').status.dead,true);assert.equal(r.state.suspended,null);assert.equal(r.state.pendingDeathResponses,undefined);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.ownerId==='bones'&&e.body.when==='drops').length,0);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

// 0.8.330: a defender interrupt that would only stun the attacker no longer holds the burst back — the attacker has
// dropped, so the window is not offered (the seat keeps its immediate action) and the burst lands.
test('pass45 death: a defender stun aimed at the dropped attacker is not offered; the burst lands (0.8.330)',()=>{
 const {r,setup}=fight(false,s=>{const h=s.combatants.find(c=>c.id==='hero')!;if(h.kind!=='pc')throw Error('fixture');h.triggers=[{...shield,label:'pass45 stun',then:{effects:[{kind:'condition',condition:'stunned',duration:'eont',who:'target'}]}}];});
 assert.equal(r.log.filter(e=>e.body.type==='AttackResolved'&&e.body.attackerId==='bones').length,2);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.ownerId==='bones'&&e.body.when==='drops').length,1);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass45 stun').length,0);
 assert.ok(r.log.some(e=>e.body.type==='Note'&&/pass45 stun: not taken/.test(e.body.text)));
 assert.equal(r.at('hero').hp,92);assert.equal(r.at('hero').actions.immediateUsedRound,null);assert.equal(r.state.suspended,null);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: lethal monster damage precedes self-healing reactions and notifies living observers once',()=>{
 const {r,setup}=fight(false,s=>{const b=s.combatants.find(c=>c.id==='bones')!;if(b.kind!=='monster')throw Error('fixture');
 b.passives={...b.passives,triggers:[{when:'takesDamage',who:'self',actionCost:'none',auto:true,label:'pass45 corpse self heal',then:{effects:[{kind:'heal',amount:100,who:'self'}]}}]};
 const k=s.combatants.find(c=>c.id==='killer')!;if(k.kind!=='pc')throw Error('fixture');k.triggers=[{when:'takesDamage',who:'enemy',actionCost:'none',auto:true,label:'pass45 living intake observer',then:{effects:[{kind:'heal',tempHp:1,who:'self'}]}}];});
 assert.equal(r.at('bones').status.dead,true);assert.equal(r.at('bones').hp,-23);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass45 corpse self heal').length,0);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass45 living intake observer').length,1);
 const died=r.log.findIndex(e=>e.body.type==='Died'&&e.body.combatantId==='bones');const observed=r.log.findIndex(e=>e.body.type==='TriggerFired'&&e.body.label==='pass45 living intake observer');assert.ok(died>=0&&observed>died);
 const d=r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(d);r.state=JSON.parse(JSON.stringify(r.state));r.do({type:'DeclineReaction',actorId:d.forId,decisionId:d.id});
 assert.equal(r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,1);assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: completed terminal response leaves a corpse unable to heal or attack in live combat',()=>{
 const {r,setup}=fight(false,s=>s.combatants.push(monster('remaining',{pos:{x:11,y:11,elev:0},initiativeBonus:-20})));
 const d=r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(d);r.state=JSON.parse(JSON.stringify(r.state));r.do({type:'DeclineReaction',actorId:d.forId,decisionId:d.id});
 assert.equal(r.state.suspended,null);assert.equal(r.state.phase,'combat');const before=r.at('bones').hp;
 r.do({type:'ApplyEffect',actorId:'host',sourceId:'killer',targetId:'bones',effect:{kind:'heal',amount:200}});assert.equal(r.at('bones').hp,before);
 const powerId=r.at('bones').powers.find(p=>p.def.name==='Scimitar')!.def.id;
 const result=r.tryDo({type:'Attack',actorId:'bones',powerId,targetIds:['hero']});assert.equal(result.legality.legal,false);assert.match(result.legality.reasons.join(' '),/dead/i);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});

test('pass45 death: melee knockout choice still waits without death or burst',()=>{
 const {r,setup}=fight(true,s=>{s.options={...s.options,knockOutPolicy:'ask'};});
 assert.equal(r.at('bones').status.dead,false);assert.ok(r.state.pendingDecisions.some(d=>d.kind==='knockOut'));
 assert.equal(r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='bones').length,0);
 assert.equal(r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.ownerId==='bones'&&e.body.when==='drops').length,0);
 assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
});
