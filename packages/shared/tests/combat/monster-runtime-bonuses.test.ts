import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {compileMonster,monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/monster-runtime-bonuses.json',import.meta.url),'utf8'));
for(const row of rows)test(`printed save bonus counts once: ${row.source.name}`,()=>{
 const m=parseCompendiumMonster(row.source)!;assert.ok(Number.isFinite(m.savingThrows));const foe=monsterSetupFrom(m,{id:'foe',pos:{x:8,y:8,elev:0}});foe.initiativeBonus=10;foe.powers=[];foe.modifiers=[];foe.passives={saveBonuses:foe.passives?.saveBonuses};const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30}),foe]};const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'condition',condition:'custom',duration:'saveEnds'}});r.endTurn();r.d20(5);r.endTurn();const e=r.log.find(e=>e.body.type==='SaveRolled')!.body;if(e.type==='SaveRolled')assert.equal(e.total,5+m.savingThrows);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
for(const [name,powerName,base,bloodiedTotal] of [['Dragonborn Hunter','Katar',22,23],['Deranged Champion','Rotting Slam',17,19]] as const)for(const bloodied of [false,true])test(`${name}: bloodied=${bloodied} printed attack total`,()=>{
 const row=rows.find((r:any)=>r.source.name===name),m=parseCompendiumMonster(row.source)!;const raw=m.powers.find(p=>p.name===powerName)!;assert.equal(raw.bloodiedAttackBonus,bloodiedTotal);assert.ok(raw.hitDamage);const foe=monsterSetupFrom(m,{id:'foe',pos:{x:4,y:3,elev:0}});foe.initiativeBonus=30;foe.hp=bloodied?Math.floor(foe.maxHp/2):foe.maxHp;foe.powers=foe.powers.filter(p=>p.name===powerName);foe.passives={};const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[pc('hero',{initiativeBonus:10,maxHp:1000,pos:{x:3,y:3,elev:0}}),foe]};const r=runner(createEncounter(structuredClone(s)));r.start();r.d20(2);r.die(6,1,1);r.die(8,1,1,1);r.do({type:'UsePower',actorId:'foe',powerId:foe.powers[0].id,targetIds:['hero']});const e=r.log.find(e=>e.body.type==='AttackResolved')!.body;if(e.type==='AttackResolved')assert.equal(e.total,2+(bloodied?bloodiedTotal:base));assert.equal(r.at('hero').hp,1000-(name==='Dragonborn Hunter'?8:bloodied?12:9));assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
test('only-while-bloodied trait head is retained as a condition, not a keyword',()=>{
 const row=rows.find((r:any)=>r.source.name==='Dragonborn Hunter'),m=parseCompendiumMonster(row.source)!;const trait=m.traits.find(t=>t.name==='Dragonborn Fury')!;assert.match(trait.description,/^While bloodied,/);assert.equal(trait.keywords?.includes('only while bloodied')??false,false);const c=compileMonster(m);assert.ok(c.modifiers.some(x=>x.source==='Dragonborn Fury'&&x.predicate.kind==='self.bloodied'));const p=c.powers.find(p=>p.name==='Katar')!;assert.equal(p.modifiers?.some(m=>m.source.includes('bloodied attack total'))??false,false);
});
