import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compileItem,compileItemPower,parseItemPowerBlock} from '../../src/combat/compileItemPower.js';
const ctx={level:10,abilities:{str:18,con:16,dex:14,int:20,wis:22,cha:24},weaponDieExpr:'1d8'};
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/item-attack-prefixes.json',import.meta.url),'utf8'));
for(const name of ['Clockwork Bomb (level 9)','Immurement of the Mordant Hideaway (epic tier)','Robe of the Archfiend +4'])test(`${name}: delayed attack is not granted immediately`,()=>{
 const row=rows.find((r:any)=>r.source.name===name);const c=compileItem({...row.source,id:row.id},ctx);assert.ok(c.powers.length);for(const p of c.powers){assert.equal(p.def.attack,undefined);assert.deepEqual(p.def.hit,[]);assert.deepEqual(p.def.effect,[]);assert.ok(p.notAutomated.some(n=>n.includes('unsupported attack setup')));}
});
for(const name of ['Cloak of Arachnida +3','Scorpion Carapace Armor +6'])test(`${name}: printed trigger survives attack extraction`,()=>{
 const row=rows.find((r:any)=>r.source.name===name);const c=compileItem({...row.source,id:row.id},ctx);const p=c.powers.find(p=>p.def.attack)!;assert.ok(p);assert.ok(p.def.trigger);assert.ok(p.def.trigger!.when);
});
for(const prefix of ['If you are bloodied,','After the target spends a healing surge,','You take 5 damage, then','Each round, at the start of your turn,'])test(`unknown attack setup cannot silently vanish: ${prefix}`,()=>{
 const c=compileItemPower(`Power (Daily): Standard Action. ${prefix} make an attack: Ranged 5; +10 vs. Reflex; 2d6 fire damage.`,'Test','',ctx);assert.equal(c.def.attack,undefined);assert.deepEqual(c.def.effect,[]);assert.ok(c.notAutomated.length);
});
test('explicit trigger followed by Effect does not duplicate the attack into Effect',()=>{
 const p=parseItemPowerBlock('Power (Encounter): Immediate Reaction. Trigger: An enemy hits you. Effect: Make an attack: Ranged 5; +10 vs. Reflex; 2d6 fire damage.','Reactive');assert.equal(p.input.triggerLine,'An enemy hits you.');assert.equal(p.input.effectLine,null);assert.equal(p.input.computedAttackBonus,10);
});

test('your level is the character level, never the item level',()=>{
 const row=rows.find((r:any)=>r.source.name==='Scorpion Carapace Armor +6');for(const level of [10,20,30]){const p=compileItem({...row.source,id:row.id},{...ctx,level}).powers.find(p=>p.def.attack)!;assert.equal(p.def.attack!.bonus,level+4);assert.equal(p.def.trigger?.when,'moved');}
});
test('a compound trigger is not claimed as fully interpreted',()=>{
 const row=rows.find((r:any)=>r.source.name==='Cloak of Arachnida +3');const c=compileItem({...row.source,id:row.id},ctx);assert.ok(c.notAutomated.some(n=>n.includes('Compound trigger')));
});
