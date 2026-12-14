import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup,MonsterSetup} from '../../src/combat/types.js';
// Martial Power39/42: beast has two own surges, value one quarter maxHP.
// Sentinel owner-pool healing is a separate contract; never synthesize its own2.
function scene(surgesUsed=0){
 const heal=power({id:'pass51-surge',name:'Surge heal control',kind:'utility',action:'free',area:{kind:'ranged',range:10},targets:{count:'one',filter:'ally'},effect:[{kind:'heal',surge:true}]});
 const free=power({...heal,id:'pass51-free',name:'Surge-free heal control',effect:[{kind:'heal',amount:1}]});
 const beast=monster('beast',{side:'party',ownerId:'owner',companion:{kind:'beast',acts:'ownersTurn'},maxHp:38,hp:5,surges:2,surgesUsed,surgeValue:9,powers:[],pos:{x:3,y:2,elev:0}} as Partial<MonsterSetup>);
 const setup:EncounterSetup={seed:51,options:{mode:'delve',exploration:true},battlefield:arena(),combatants:[pc('owner',{pos:{x:2,y:2,elev:0},surges:7,powers:[heal,free]}),beast,pc('other',{pos:{x:6,y:2,elev:0},surges:6}),monster('other-beast',{side:'party',ownerId:'other',companion:{kind:'beast',acts:'ownersTurn'},maxHp:38,hp:5,surges:2,surgeValue:9,powers:[],pos:{x:7,y:2,elev:0}} as Partial<MonsterSetup>)]};
 const r=runner(createEncounter(JSON.parse(JSON.stringify(setup))));return {r,setup};
}
function replay(s:ReturnType<typeof scene>,rejected=0){const p=replayEvents(s.setup,JSON.parse(JSON.stringify(s.r.log)),s.r.state.rngLog);assert.deepEqual(p.state,s.r.state);assert.equal(p.rejected.length,rejected);assert.equal(p.rolls.used,p.rolls.recorded);}
test('pass51 Ranger own2/value9 consumes beast pool only; empty pool rejects without mutation; replay',()=>{
 const s=scene();assert.equal(s.r.at('beast').surges,2);assert.equal(s.r.at('beast').surgesPerDay,2);assert.equal(s.r.at('beast').surgeValue,9);
 const use=()=>s.r.do({type:'UsePower',actorId:'owner',powerId:'pass51-surge',targetIds:['beast']});
 use();assert.equal(s.r.at('beast').hp,14);assert.equal(s.r.at('beast').surges,1);use();assert.equal(s.r.at('beast').hp,23);assert.equal(s.r.at('beast').surges,0);
 const stateBefore=structuredClone(s.r.state),ownerActionsBefore=structuredClone(s.r.at('owner').actions),powerUseBefore=structuredClone(s.r.at('owner').powers.find(p=>p.def.id==='pass51-surge')),rngBefore=structuredClone(s.r.state.rngLog);stateBefore.version=0;stateBefore.lastCmd=0;stateBefore.lastSeq=0;
 const refused=s.r.tryDo({type:'UsePower',actorId:'owner',powerId:'pass51-surge',targetIds:['beast']});
 assert.equal(refused.legality.legal,false);assert.match(refused.legality.reasons.join(' '),/no healing surge/i);assert.deepEqual(refused.events.map(e=>e.body.type),['CommandRejected']);
 const stateAfter=structuredClone(s.r.state);stateAfter.version=0;stateAfter.lastCmd=0;stateAfter.lastSeq=0;
 assert.equal(s.r.at('beast').hp,23,'rejection leaves HP unchanged');assert.equal(s.r.at('beast').surges,0,'rejection leaves surge pool unchanged');assert.deepEqual(s.r.at('owner').actions,ownerActionsBefore,'rejection spends no action');assert.deepEqual(s.r.at('owner').powers.find(p=>p.def.id==='pass51-surge'),powerUseBefore,'rejection records no power use');assert.deepEqual(s.r.state.rngLog,rngBefore,'rejection consumes no RNG');assert.deepEqual(stateAfter,stateBefore,'rejection leaves gameplay state immutable apart from rejection audit cursors');
 assert.equal(s.r.at('owner').surges,7);assert.equal(s.r.at('other-beast').surges,2);assert.equal(s.r.at('other').surges,6);replay(s,1);
});
test('pass51 surge-free healing and short rest do not refill beast daily pool; replay',()=>{const s=scene(1);s.r.do({type:'UsePower',actorId:'owner',powerId:'pass51-free',targetIds:['beast']});assert.equal(s.r.at('beast').hp,6);assert.equal(s.r.at('beast').surges,1);s.r.do({type:'ShortRest',actorId:'host'});assert.equal(s.r.at('beast').surges,1);replay(s);});
test('pass51 extended rest restores explicitly bound Ranger daily pool; replay',()=>{const s=scene(2);assert.equal(s.r.at('beast').surges,0);s.r.do({type:'ShortRest',actorId:'host'});assert.equal(s.r.at('beast').surges,0);s.r.do({type:'ExtendedRest',actorId:'host'});assert.equal(s.r.at('beast').surges,2);replay(s);});
for(const kind of [undefined,'beast','animal'] as const)test('pass51 omitted resource inputs preserve zero defaults '+kind,()=>{const c=monster('control',{side:'party',ownerId:kind?'owner':undefined,maxHp:38,...(kind?{companion:{kind,acts:'ownersTurn' as const}}:{})});const state=createEncounter({seed:51,options:{mode:'delve',exploration:true},battlefield:arena(),combatants:[pc('owner'),c]});assert.equal(state.combatants.control.surges,0);assert.equal(state.combatants.control.surgesPerDay,0);assert.equal(state.combatants.control.surgeValue,9);const r=runner(state);r.do({type:'ExtendedRest',actorId:'host'});assert.equal(r.at('control').surges,0);assert.equal(r.at('control').surgesPerDay,0);});

test('pass51 dead beast stays dead and spent through extended rest; replay',()=>{const s=scene(2);s.r.do({type:'SetHp',actorId:'host',targetId:'beast',hp:-38});assert.equal(s.r.at('beast').status.dead,true);const hp=s.r.at('beast').hp;s.r.do({type:'ExtendedRest',actorId:'host'});assert.equal(s.r.at('beast').status.dead,true);assert.equal(s.r.at('beast').hp,hp);assert.equal(s.r.at('beast').surges,0);replay(s);});
