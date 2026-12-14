import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compileItem,compileItemPower} from '../../src/combat/compileItemPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const ctx={level:11,abilities:{str:18,con:16,dex:14,int:12,wis:10,cha:8}};
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/item-attack-headers.json',import.meta.url),'utf8'));
for(const [header,filter,count] of [['each creature in burst','creature','each'],['each enemy in burst','enemy','each'],['enemies','enemy','each'],['each ally in burst','ally','each'],['one creature','creature','one']] as const)test(`inline target header: ${header}`,()=>{
 const c=compileItemPower(`Power (Daily): Standard Action. Make an attack: Close burst 2; targets ${header}; +10 vs. Reflex; on a hit, 5 damage.`,'Header','Daily',ctx);assert.equal(c.def.targets.filter,filter);assert.equal(c.def.targets.count,count);assert.deepEqual(c.notAutomated,[]);
});
for(const [annotation,expected] of [['apply a bonus to the attack roll equal to 5',14],['add 4 as an enhancement bonus to the attack roll',13]] as const)test(`bound bonus annotation: ${annotation}`,()=>{
 const c=compileItemPower(`Power (Daily): Standard Action. Make an attack: Ranged 5; Strength vs. Reflex (${annotation}); on a hit, 5 damage.`,'Bonus','Daily',ctx);assert.equal(c.def.attack?.bonus,expected);assert.deepEqual(c.notAutomated,[]);
});
for(const annotation of ['apply a bonus to the attack roll equal to 5 against undead','add 5','add 5 as an enhancement bonus to damage rolls'])test(`unknown annotation remains visible: ${annotation}`,()=>{
 const c=compileItemPower(`Power (Daily): Standard Action. Make an attack: Ranged 5; Strength vs. Reflex (${annotation}); on a hit, 5 damage.`,'Bonus','Daily',ctx);assert.equal(c.def.attack?.bonus,9);assert.ok(c.notAutomated.length);
});
test('fixed printed base receives an explicitly additional bonus only once',()=>{
 const c=compileItemPower('Power (Daily): Standard Action. Make an attack: Ranged 5; +10 vs. Reflex (apply a bonus to the attack roll equal to 5); on a hit, 5 damage.','Bonus','Daily',ctx);assert.equal(c.def.attack?.bonus,15);
});
test('canonical Spark targets creatures and Clutch targets enemies',()=>{
 for(const [name,filter] of [["Alchemist's Spark (level 8)",'creature'],['The Clutch of Lolth +6','enemy']] as const){const row=rows.find((r:any)=>r.source.name===name);const c=compileItem({id:row.id,...row.source},ctx);assert.equal(c.powers[0].def.targets.filter,filter);}
});
for(const roll of [5,6])test(`canonical Sunblade bound +5 attack threshold at ${roll}`,()=>{
 const row=rows.find((r:any)=>r.source.name==='Sunblade +5');const c=compileItem({id:row.id,...row.source},ctx);const p=c.powers.find(p=>p.def.usage.kind==='itemDaily')!.def;assert.equal(p.attack?.bonus,14);assert.equal(p.targets.filter,'enemy');
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{level:11,initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,defenses:{ac:20,fort:20,ref:20,will:20},pos:{x:4,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.d20(roll);r.do({type:'UsePower',actorId:'hero',powerId:p.id,targetIds:['foe']});assert.equal(r.at('foe').hp<100,roll===6);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
test('creature-targeting area damages an ally, enemy-only area excludes one',()=>{
 for(const target of ['each creature in burst','each enemy in burst']){const p=compileItemPower(`Power (Daily): Standard Action. Make an attack: Close burst 2; targets ${target}; +10 vs. Reflex; on a hit, 5 damage.`,'Header','Daily',ctx).def;const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),pc('ally',{initiativeBonus:10,pos:{x:4,y:3,elev:0}}),monster('foe',{pos:{x:5,y:3,elev:0}})]};const r=runner(createEncounter(s));r.start();const before=r.at('ally').hp;r.d20(19,19);r.do({type:'UsePower',actorId:'hero',powerId:p.id,targetIds:['foe']});assert.equal(r.at('ally').hp,before-(target.includes('creature')?5:0));}
});
