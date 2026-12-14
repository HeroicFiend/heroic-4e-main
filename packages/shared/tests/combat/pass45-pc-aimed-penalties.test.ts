import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,rba,longbow} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const aimed=JSON.parse(readFileSync(new URL('./fixtures/pass44-aimed-shot.json',import.meta.url),'utf8')).source.source;
const rules=readFileSync(new URL('./fixtures/pass45-pc-penalty.jsonl',import.meta.url),'utf8').trim().split('\n').map(l=>JSON.parse(l));
// Independent oracle: RC314 Penalty adds distinct-source penalties. RC219/220
// gives superior cover and total concealment separate -5 penalties. Aimed
// modifies each existing penalty to -2; it does not supply either penalty.
// Two independent obstacles here: an arrow slit and darkness. The same-named
// game-element exception is deliberately not represented by this fixture.
const abilities={str:10,con:10,dex:18,int:10,wis:10,cha:10};
function setup(){
 const c=compilePcPower({id:aimed.id,name:aimed.name,level:1,usage:aimed.powerUsage,actionType:aimed.actionType,attackType:aimed.attackType,
 keywords:aimed.keywords,className:aimed.className,target:null,attackLine:null,hitLine:null,missLine:null,effectLine:aimed.fields.Effect,
 computedAttackBonus:null,computedDamageExpression:null,targetDefense:null},{level:1,abilities,weaponDieExpr:longbow.dieExpr});
 const basic=rba(6,'1d10+4',{id:'pass45-penalty-rba'});
 const setup:EncounterSetup={seed:42,battlefield:arena(12,12,{superiorCover:['7,2'],totalConcealment:['7,2']}),
 options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
 pc('hero',{initiativeBonus:30,abilities,weapon:longbow,actionPoints:1,powers:[c.def,basic]}),
 monster('foe',{initiativeBonus:0,pos:{x:7,y:2,elev:0},maxHp:100,defenses:{ac:12,fort:12,ref:12,will:12},powers:[]})]};
 return {setup,c,basic};
}
test('official local Penalty source is retained with its named-source exception',()=>{
 const row=rules.find(r=>r.id==='sheepy_glossary_glossary549');assert.equal(row.sourceHash,'0be674d41b9f8d4832ddd325c11bfce58584a4c68aaff76f43683bac48380c53');
 assert.match(row.source.description,/Penalties add together, unless they're from the same named game element/);
});
test('independent superior cover and total concealment: -4 Aimed, -10 later ordinary, replay',()=>{
 const s=setup(),r=runner(createEncounter(structuredClone(s.setup)));r.start();r.d20(10,10);r.die(10,5);
 const first=r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id}).map(e=>e.body).find(e=>e.type==='AttackResolved');
 assert.ok(first);assert.equal(first.natural,10);assert.equal(first.total,12);assert.equal(first.outcome,'hit');
 assert.deepEqual(first.terms.filter(t=>t.label==='superior cover'||t.label==='total concealment').map(t=>t.value),[-2,-2]);
 assert.equal(r.at('foe').hp,91);
 r.do({type:'SpendActionPoint',actorId:'hero'});
 const later=r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']}).map(e=>e.body).find(e=>e.type==='AttackResolved');
 assert.ok(later);assert.equal(later.total,6);assert.equal(later.outcome,'miss');
 assert.deepEqual(later.terms.filter(t=>t.label==='superior cover'||t.label==='total concealment').map(t=>t.value),[-5,-5]);
 assert.equal(r.at('foe').hp,91);
 const rep=replayEvents(s.setup,r.log,r.state.rngLog);assert.deepEqual(rep.state,r.state);assert.deepEqual(rep.rejected,[]);assert.equal(rep.rolls.used,rep.rolls.recorded);
});
