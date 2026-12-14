// Runtime acceptance for the mixed typed-damage capability (pass44 oracles, implemented in
// pass69). Promoted from rules-compiler/pass44-damage-runtime.test.mts into the combat glob when
// it went green, so it guards every run. Source oracles: rules-compiler/pass44-damage.md;
// implementation receipt: rules-compiler/pass69-pass44-runtime.md.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {encounter,pc,runner,evs} from './harness.js';
const row=JSON.parse(fs.readFileSync(new URL('./fixtures/pass44-damage-knight-accordant.json',import.meta.url),'utf8'));
function run(name:string,natural:number,die:number,resist=0,control?:{hit:string;resistAll?:number;vulnerableCold?:number;weakened?:boolean}){
 const source=control?{...row.source,description:row.source.description.replace('1d8+6 plus 3 force damage (critical 1d8+14 plus 3 force)',control.hit)}:row.source;
 const m=parseCompendiumMonster(source)!;
 const enemy=monsterSetupFrom(m,{id:'pass44-damage-knight',pos:{x:3,y:2,elev:0},controller:'brain'});
 enemy.initiativeBonus=100;enemy.powers=enemy.powers.filter(p=>p.name===name);
 const r=runner(encounter({combatants:[enemy,pc('pass44-damage-target',{pos:{x:name==='Longbow'?6:2,y:2,elev:0},maxHp:200,initiativeBonus:0,resist:control?.resistAll?[{type:'all',value:control.resistAll}]:resist?[{type:'force',value:resist}]:[],vulnerable:control?.vulnerableCold?[{type:'cold',value:control.vulnerableCold}]:[]})]}));
 r.start();if(control?.weakened)r.at(enemy.id).conditions.push({id:'pass44-damage-weakened',kind:'weakened',sourceId:null,duration:{kind:'untilEndOfEncounter'}});r.d20(natural);r.die(name==='Longbow'?10:8,die);
 const events=r.do({type:'Attack',actorId:enemy.id,powerId:enemy.powers[0].id,targetIds:['pass44-damage-target']});
 return {r,events,power:enemy.powers[0],loss:200-r.at('pass44-damage-target').hp};
}

test('pass44-damage canonical normal War Pick: 4+6+3 = 13',()=>{
 const x=run('War Pick',10,4);assert.equal(x.loss,13);assert.ok((x.power.notAutomated??[]).some(n=>/marked/.test(n)),'unhandled mark remains diagnostic');
});

test('pass44-damage canonical critical War Pick: 4+14+3 = 21',()=>{
 const x=run('War Pick',20,4);assert.equal(evs(x.events,'AttackResolved')[0].outcome,'crit');assert.equal(x.loss,21);
});

test('pass44-damage force resistance5 absorbs only 3 force: base10 survives',()=>{
 assert.equal(run('War Pick',10,4,5).loss,10);
});

test('pass44-damage held-out canonical Longbow: 4+1+3 = 8',()=>{
 assert.equal(run('Longbow',10,4).loss,8);
});

test('pass44-damage negative: missed War Pick deals no hit damage',()=>{
 const x=run('War Pick',1,4);assert.equal(x.loss,0);assert.equal(evs(x.events,'DamageApplied').length,0);
});

test('pass44-damage RC226 uniform cold vulnerability before weakened rounding',()=>{
 const x=run('War Pick',10,4,0,{hit:'16 cold damage',vulnerableCold:5,weakened:true});
 assert.equal(x.loss,10);assert.equal(evs(x.events,'DamageApplied').length,1);
});

test('pass44-damage RC224/226 uniform cold resistAll5 before halving rounds down',()=>{
 const x=run('War Pick',10,4,0,{hit:'16 cold damage',resistAll:5,weakened:true});
 assert.equal(x.loss,5);assert.equal(evs(x.events,'DamageApplied').length,1);
});
