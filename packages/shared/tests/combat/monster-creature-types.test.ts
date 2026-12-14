import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,power,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/monster-creature-types.json',import.meta.url),'utf8'));
for(const [name,types] of [
 ['Elder Pyroclastic Dragon',['elemental','magical beast','dragon']],
 ['Spirit Devourer',['undead']],['Havoc Goristro',['demon']],['Duergar Blasphemer',['devil']],
 ['Infiltrator Warforged Prototype',['living construct']],['Fastieth',['mount']],
] as Array<[string,string[]]>)test(`canonical creature metadata survives import and combat setup: ${name}`,()=>{
 const row=rows.find((r:any)=>r.source.name===name),m=parseCompendiumMonster(row.source)!;
 const foe=monsterSetupFrom(m,{id:'foe',pos:{x:7,y:3,elev:0}});foe.initiativeBonus=-20;foe.powers=[];foe.passives={};foe.modifiers=[];
 const hero=pc('hero',{initiativeBonus:100,pos:{x:2,y:3,elev:0},powers:types.map((type,i)=>power({id:`p${i}`,name:type,area:{kind:'ranged',range:20},targets:{count:'one',filter:'creature',predicate:{kind:'target.creatureType',any:[type]}},attack:{kind:'ranged',vs:'ac',bonus:100},hit:[{kind:'damage',damage:{flat:1,type:[]}}]}))});
 const s:EncounterSetup={seed:42,battlefield:arena(20,20),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[hero,foe]};const r=runner(createEncounter(structuredClone(s)));r.start();for(const [i,type] of types.entries()){assert.ok(r.at('foe').creatureType?.includes(type),type);assert.equal(r.check({type:'UsePower',actorId:'hero',powerId:`p${i}`,targetIds:['foe']}).legal,true);}
 if(name==='Elder Pyroclastic Dragon'){assert.equal(m.type,'magical beast');assert.equal(r.at('foe').creatureType?.includes('beast'),false);}
 assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
for(const quote of ["'",'"',''])test(`type header accepts HTML class quoting ${quote}`,()=>{const row=rows.find((r:any)=>r.source.name==='Havoc Goristro');const source={...row.source,description:row.source.description.replace(/class=type/g,`class=${quote}type${quote}`)};assert.ok(parseCompendiumMonster(source)!.keywords.includes('demon'));});
