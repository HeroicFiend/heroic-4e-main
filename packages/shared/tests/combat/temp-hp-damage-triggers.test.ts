import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup,TriggerDef} from '../../src/combat/types.js';
function setup(temp:number,resist:number,react:'hit'|'takesDamage'){
 const trigger:TriggerDef={when:react,who:'self',actionCost:'none',auto:true,label:'Damage-based healing',then:{effects:[{kind:'heal',ofDamage:'triggeringAttack',who:'self'}]}};
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,maxHp:100,hp:50,triggers:react==='hit'?[trigger]:[],pos:{x:3,y:3,elev:0},powers:[power({id:'p',name:'Strike',area:{kind:'ranged',range:10},attack:{kind:'ranged',vs:'ac',bonus:20},hit:[{kind:'damage',damage:{flat:6,type:['fire']}}]})]}),monster('foe',{initiativeBonus:10,maxHp:100,hp:50,pos:{x:6,y:3,elev:0},passives:{resist:[{type:'fire',value:resist}],triggers:react==='takesDamage'?[trigger]:[]}})]};
 const r=runner(createEncounter(structuredClone(s)));r.start();if(temp)r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'heal',tempHp:temp,who:'target'}});r.d20(10);r.do({type:'UsePower',actorId:'hero',powerId:'p',targetIds:['foe']});return {s,r};
}
for(const react of ['hit','takesDamage'] as const)for(const [temp,resist,damage,hpLoss] of [[10,0,6,0],[2,0,6,4],[10,3,3,0],[10,10,0,0],[0,0,6,6]])test(`${react} sees actual damage through temp=${temp}, resist=${resist}`,()=>{
 const {s,r}=setup(temp,resist,react);assert.equal(r.at('hero').hp,50+(react==='hit'?damage:0));assert.equal(r.at('foe').hp,50-hpLoss+(react==='takesDamage'?damage:0));const e=r.log.find(e=>e.body.type==='DamageApplied')!.body;if(e.type==='DamageApplied'){assert.equal(e.amount,hpLoss);assert.equal(e.damageTaken,damage);}assert.equal(r.at('foe').tempHp,Math.max(0,temp-damage));const fired=r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='Damage-based healing');if(react==='takesDamage')assert.equal(fired.length,damage>0?1:0);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
