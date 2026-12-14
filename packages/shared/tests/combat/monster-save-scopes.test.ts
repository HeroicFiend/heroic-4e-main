import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCompendiumMonster,parseMonsterSavingThrows} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,runner} from './harness.js';
import type {EncounterSetup,Effect} from '../../src/combat/types.js';
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/monster-save-scopes.json',import.meta.url),'utf8'));
for(const [name,base,conditional,keyword] of [['Infiltrator Warforged Prototype',0,2,'ongoing'],['Firbolg Moon Seer',0,2,'charm'],['Vlaakith',5,7,'charm'],['Sand Bride',2,4,'immobilized'],['Eladrin Winter Knight',0,5,'charm']] as const)for(const matches of [false,true])test(`${name}: save matches printed restriction=${matches}`,()=>{
 const row=rows.find((r:any)=>r.source.name===name),m=parseCompendiumMonster(row.source)!;assert.equal(m.savingThrows,base);const foe=monsterSetupFrom(m,{id:'foe',pos:{x:7,y:3,elev:0}});foe.initiativeBonus=10;foe.powers=[];foe.passives={};foe.modifiers=foe.modifiers?.filter(x=>x.source==='Printed saving throws');const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30}),foe]};const r=runner(createEncounter(structuredClone(s)));r.start();const effect:Effect=matches&&keyword==='ongoing'?{kind:'ongoing',amount:1,type:'untyped'}:{kind:'condition',condition:matches&&keyword==='immobilized'?'immobilized':'weakened',duration:'saveEnds',data:{keywords:matches?[keyword]:[]}};r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect});r.endTurn();r.d20(3);r.endTurn();const e=r.log.find(e=>e.body.type==='SaveRolled')!.body;if(e.type==='SaveRolled')assert.equal(e.total,3+(matches?conditional:base));assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
test('complete save list is one OR bonus, not one bonus per keyword',()=>assert.deepEqual(parseMonsterSavingThrows('+2 against charm effects, immobilized, restrained, and slowed'),{base:0,scopes:[{value:2,against:['charm','immobilized','restrained','slowed']}],notes:[]}));
for(const text of ['+2 against charm effects caused by enemies','+5; whenever an attack applies an effect, make a saving throw','+2 (+4 against poison while bloodied)'])test(`unconsumed saving-throw text remains diagnostic: ${text}`,()=>assert.deepEqual(parseMonsterSavingThrows(text).notes,[text]));
test('missing save header retains role default; an explicit scoped header does not',()=>{assert.equal(parseMonsterSavingThrows('',5).base,5);assert.equal(parseMonsterSavingThrows('+2 against fear',5).base,0);});
