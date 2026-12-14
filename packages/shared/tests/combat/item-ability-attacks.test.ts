import fs from 'node:fs';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileItemPower} from '../../src/combat/compileItemPower.js';
const abilities={str:18,con:16,dex:14,int:12,wis:10,cha:8};
const compile=(formula:string,level=11,itemLevel:number|null=null)=>compileItemPower(`Power (Daily): Standard Action. Make an attack: Ranged 5; ${formula} vs. Will; on a hit, the target is dazed (save ends).`,'Formula fixture','Daily',{level,abilities},itemLevel);
for(const [ability,mod] of [['Strength',4],['Constitution',3],['Dexterity',2],['Intelligence',1],['Wisdom',0],['Charisma',-1]] as const)test(`single ability ${ability}`,()=>{
 const c=compile(ability);assert.equal(c.def.attack?.bonus,5+mod);assert.deepEqual(c.notAutomated,[]);
});
for(const [formula,total] of [['Charisma Modifier + 6',10],['Strength +4',13],['Dexterity - 2',5]] as const)test(`item attack formula ${formula}`,()=>assert.equal(compile(formula).def.attack?.bonus,total));
for(const level of [1,2,11,12,30])test(`half level floors at ${level}`,()=>assert.equal(compile('Strength + 2',level).def.attack?.bonus,6+Math.floor(level/2)));
test('fixed printed bonus does not add character half level',()=>assert.equal(compile('+8',21).def.attack?.bonus,8));
test('item-level bonus uses item level without character half level',()=>assert.equal(compile("The item's level + 3",21,7).def.attack?.bonus,10));
for(const formula of ['Strength or Charisma','Primary ability + 6','highest ability modifier'])test(`unresolved choices stay visible: ${formula}`,()=>assert.ok(compile(formula).notAutomated.some(n=>n.includes('no computed attack bonus'))));

const circlet=JSON.parse(fs.readFileSync(new URL('./fixtures/telepathy-circlet.json',import.meta.url),'utf8'));
for(const roll of [7,8])test(`canonical Telepathy Circlet attack boundary: d20 ${roll}`,()=>{
 const c=compileItemPower(circlet.power,circlet.name,'Daily',{level:25,abilities:{...abilities,cha:18}});
 assert.deepEqual(c.notAutomated,[]);assert.equal(c.def.attack?.bonus,22);
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{level:25,initiativeBonus:30,powers:[c.def],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,defenses:{ac:30,fort:30,ref:30,will:30},pos:{x:6,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(roll);r.do({type:'UsePower',actorId:'hero',powerId:c.def.id,targetIds:['foe']});assert.equal(r.at('foe').conditions.some(c=>c.kind==='dazed'),roll===8);const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});

for(const [formula,expected] of [['Strength + 2',11],['+9',9]] as const)test(`explicit Attack field resolves ${formula}`,()=>{
 const c=compileItemPower(`Power (Daily): Standard Action. Attack: ${formula} vs. AC. Hit: 5 damage.`,'Explicit fixture','Daily',{level:11,abilities});assert.equal(c.def.attack?.bonus,expected);assert.ok(!c.notAutomated.some(n=>n.includes('no computed attack bonus')));
});
test('explicit unresolved Attack field is no longer silently given a zero bonus',()=>{
 const c=compileItemPower('Power (Daily): Standard Action. Attack: Primary ability vs. AC. Hit: 5 damage.','Explicit fixture','Daily',{level:11,abilities});assert.ok(c.notAutomated.some(n=>n.includes('no computed attack bonus')));
});
