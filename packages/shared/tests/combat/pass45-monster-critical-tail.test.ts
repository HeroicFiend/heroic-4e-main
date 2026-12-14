import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const rows=fs.readFileSync(new URL('./fixtures/pass45-monster-critical-tail.jsonl',import.meta.url),'utf8').trim().split('\n').map(x=>JSON.parse(x));
function source(id:string){return rows.find(x=>x.id===`sheepy_monster_monster${id}`).source;}
function compiled(id:string,name:string,input=source(id)){
 const s=monsterSetupFrom(parseCompendiumMonster(input)!,{id:'pass45-monster-critical',pos:{x:3,y:3,elev:0},controller:'brain'});s.initiativeBonus=100;s.powers=s.powers.filter(p=>p.name===name);assert.equal(s.powers.length,1);return s;
}
for(const row of [{id:'2674',name:'Ghoulish Ray',type:'necrotic',critical:38,normal:15,critDice:'5d6'},
 {id:'3057',name:'Burning Falchion',type:'fire',critical:22,normal:10,critDice:'4d4'}]){
 test(`pass45-monster same-type source total ${row.name}: normal, crit, miss, typed resistance, replay`,()=>{
  for(const [natural,resist,expected] of [[10,0,row.normal],[20,0,row.critical],[1,0,0],[20,5,row.critical-5]]){
   const attacker=compiled(row.id,row.name);const p=attacker.powers[0];const d=p.hit.find(e=>e.kind==='damage');assert.ok(d&&d.kind==='damage');assert.deepEqual(d.damage.type,[row.type]);assert.equal(d.damage.critDice,row.critDice);
   const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[attacker,pc('pass45-monster-critical-target',{initiativeBonus:0,maxHp:200,pos:{x:row.id==='2674'?6:4,y:3,elev:0},resist:resist?[{type:row.type,value:resist}]:[]})]};
   const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(natural);r.die(8,4,4);r.die(6,3,3,3,3,3);r.die(4,2,2,2,2);
   const events=r.do({type:'Attack',actorId:attacker.id,powerId:p.id,targetIds:['pass45-monster-critical-target']});assert.equal(200-r.at('pass45-monster-critical-target').hp,expected);
   assert.equal(events.filter(e=>e.body.type==='DamageApplied').length,natural===1?0:1);
   const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);assert.deepEqual(replay.rejected,[]);assert.equal(replay.rolls.used,replay.rolls.recorded);
  }
 });
}
for(const critical of ['4d4+14 cold damage','4d4+14 fire and cold damage','4d4+14 fire damage while bloodied','4d4+14 fire damage, and the target is knocked prone','4d4+14 fire damage or 2d8+14 fire damage','4d4+14 fire damage plus 2 cold damage','4d4+14 fire damage mystery']){
 test(`pass45-monster same-type critical rejects mismatched/partial whole clause: ${critical}`,()=>{
  const input=source('3057');const changed={...input,description:input.description.replace('(crit 4d4+14 fire damage)',`(crit ${critical})`)};
  const p=compiled('3057','Burning Falchion',changed).powers[0];const d=p.hit.find(e=>e.kind==='damage');assert.ok(d&&d.kind==='damage');assert.equal(d.damage.critDice,undefined);assert.ok(p.notAutomated?.some(n=>n.includes(critical)));
 });
}
test('pass45-monster equality compares whole type sets, independent of order',()=>{
 const input=source('3057');const changed={...input,description:input.description.replace('2d4+6 fire damage','2d4+6 fire and cold damage').replace('4d4+14 fire damage','4d4+14 cold and fire damage')};
 const p=compiled('3057','Burning Falchion',changed).powers[0];const d=p.hit.find(e=>e.kind==='damage');assert.ok(d&&d.kind==='damage');assert.equal(d.damage.critDice,'4d4');assert.deepEqual(d.damage.type,['fire','cold']);
});
