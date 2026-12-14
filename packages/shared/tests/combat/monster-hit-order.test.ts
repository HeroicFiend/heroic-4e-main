import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
const dread=JSON.parse(fs.readFileSync(new URL('./fixtures/astral-dreadnought.json',import.meta.url),'utf8'));
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/monster-hit-order.json',import.meta.url),'utf8'));
test('Astral Dreadnought keeps initial dazed and two failed-save stages, not instant40 damage',()=>{
 const imported=parseCompendiumMonster(dread.source)!;const p=imported.powers.find(p=>p.name==="Chained God's Gaze")!;assert.equal(p.hitDamage,undefined);assert.match(p.hitEffect??'',/dazed.*First Failed Saving Throw.*Second Failed Saving Throw/);
 const c=compileMonster(imported).powers.find(p=>p.name==="Chained God's Gaze")!;assert.equal(c.hit.some(e=>e.kind==='damage'),false);assert.equal(c.hit[0]?.kind,'condition');assert.deepEqual(c.notAutomated??[],[]);
});
for(const row of rows)test(`canonical ongoing hit is not immediate damage: ${row.source.name}`,()=>{
 const c=compileMonster(parseCompendiumMonster(row.source)!);const p=c.powers.find(p=>p.name==='Drowning Touch'||p.name.includes('Maddening Web'))!;assert.ok(p);assert.equal(p.hit.some(e=>e.kind==='damage'),false);assert.equal(p.hit[0]?.kind,'saveGroup');
});
test('ordinary initial hit damage and grab rider are preserved',()=>{
 const c=compileMonster(parseCompendiumMonster(dread.source)!);const p=c.powers.find(p=>p.name==='Pincer Claw')!;assert.equal(p.hit[0]?.kind,'damage');assert.equal(p.hit[1]?.kind,'grab');
});

for(const hit of [false,true])test(`canonical Gaze ${hit?'hit progresses on failed saves':'miss has no hit effects'}`,()=>{
 const p=compileMonster(parseCompendiumMonster(dread.source)!).powers.find(p=>p.name==="Chained God's Gaze")!;
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[monster('foe',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,maxHp:200,pos:{x:5,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(s)));r.start();r.d20(hit?15:1);r.do({type:'UsePower',actorId:'foe',powerId:p.id,targetIds:['hero'],origin:{x:4,y:2}});assert.equal(r.at('hero').hp,200);
 if(hit){
  assert.ok(r.at('hero').conditions.some(c=>c.kind==='dazed'));r.endTurn();r.d20(1);r.endTurn();assert.ok(r.at('hero').conditions.some(c=>c.kind==='stunned'));assert.equal(r.at('hero').conditions.some(c=>c.kind==='ongoing'),false);
  r.endTurn();r.d20(1);r.endTurn();assert.ok(r.at('hero').conditions.some(c=>c.kind==='ongoing'&&c.data?.amount===40));assert.equal(r.at('hero').hp,200);r.endTurn();assert.equal(r.at('hero').hp,160);r.d20(20);r.endTurn();assert.equal(r.at('hero').conditions.length,0);
 }else assert.equal(r.at('hero').conditions.length,0);
 const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
