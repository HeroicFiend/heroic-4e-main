import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileFeature} from '../../src/combat/compileFeature.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner} from './harness.js';
import type {EncounterSetup,ConditionKind} from '../../src/combat/types.js';
const ctx={level:21,abilities:{str:18,con:16,dex:14,int:12,wis:10,cha:8}};
const compile=(text:string)=>compileFeature({id:'feat',name:'Timing fixture',kind:'feat',text},ctx);
for(const text of ['You gain resist 5 cold until the end of your next turn.','You gain vulnerable 5 fire until the end of the encounter.'])test(`timed resistance is not permanent: ${text}`,()=>{
 const c=compile(text);assert.deepEqual(c.resist,[]);assert.deepEqual(c.vulnerable,[]);assert.ok(c.notAutomated.length);
});
for(const text of ['You gain resist 5 cold.','You gain vulnerable 5 fire.'])test(`standing intake remains available: ${text}`,()=>assert.equal(compile(text).resist.length+compile(text).vulnerable.length,1));
function setup(triggers:ReturnType<typeof compile>['triggers']=[],free=false):EncounterSetup{return {seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,maxHp:100,hp:50,surgeValue:25,surges:3,actionPoints:1,triggers,...(free?{secondWindAction:'free' as const}:{}),pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,pos:{x:8,y:8,elev:0}})]};}
for(const condition of ['stunned','unconscious','surprised','petrified'] as ConditionKind[])test(`free second wind still requires ability to act: ${condition}`,()=>{
 const r=runner(createEncounter(setup([],true)));r.start();r.do({type:'ApplyEffect',actorId:'host',targetId:'hero',effect:{kind:'condition',condition,duration:'permanent'}});assert.equal(r.check({type:'SecondWind',actorId:'hero'}).legal,false);assert.equal(r.at('hero').hp,50);
});
test('free second wind remains free and can be used off turn when able to act',()=>{
 const s=setup([],true),r=runner(createEncounter(structuredClone(s)));r.start();r.endTurn();r.do({type:'SecondWind',actorId:'hero'});assert.equal(r.at('hero').hp,75);assert.equal(r.at('hero').surges,2);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
const frantic='When you spend an action point to gain an extra action, until the end of your turn, you can use your second wind as a minor action.';
test('Frantic Recovery uses its full action-point trigger and grants a timed option',()=>{
 const c=compile(frantic);assert.deepEqual(c.notAutomated,[]);assert.equal(c.secondWindAction,undefined);assert.equal(c.triggers.length,1);
 const s=setup(c.triggers),r=runner(createEncounter(structuredClone(s)));r.start();assert.equal(r.at('hero').powers.filter(p=>p.def.granted).length,0);r.do({type:'SpendActionPoint',actorId:'hero'});
 const granted=r.at('hero').powers.find(p=>p.def.granted);assert.ok(granted);assert.equal(granted.def.action,'minor');r.do({type:'UsePower',actorId:'hero',powerId:granted.def.id,targetIds:['hero']});assert.equal(r.at('hero').hp,75);assert.equal(r.at('hero').actions.minor,0);r.endTurn();assert.equal(r.at('hero').powers.some(p=>p.def.id===granted.def.id),false);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
