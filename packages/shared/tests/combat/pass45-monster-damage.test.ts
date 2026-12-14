import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const rows=readFileSync(new URL('./fixtures/pass45-monster-damage.jsonl',import.meta.url),'utf8').trim().split('\n').map(x=>JSON.parse(x));
function source(id:string){return rows.find(x=>x.id===`sheepy_monster_monster${id}`).source;}
function compiled(id:string,name:string,input=source(id)){
 const m=parseCompendiumMonster(input)!;const s=monsterSetupFrom(m,{id:'pass45-monster-attacker',pos:{x:3,y:3,elev:0},controller:'brain'});
 s.initiativeBonus=100;s.powers=s.powers.filter(p=>p.name===name);assert.equal(s.powers.length,1);return s;
}
function run(id:string,name:string,natural:number,dice:Record<number,number[]>,resistAll=0){
 const attacker=compiled(id,name);const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[attacker,
 pc('pass45-monster-target',{initiativeBonus:0,pos:{x:4,y:3,elev:0},maxHp:200,resist:resistAll?[{type:'all',value:resistAll}]:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(natural);for(const [size,values]of Object.entries(dice))r.die(Number(size),...values);
 const events=r.do({type:'Attack',actorId:attacker.id,powerId:attacker.powers[0].id,targetIds:['pass45-monster-target']});
 const rep=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(rep.state,r.state);assert.deepEqual(rep.rejected,[]);assert.equal(rep.rolls.used,rep.rolls.recorded);
 return {loss:200-r.at('pass45-monster-target').hp,events,power:attacker.powers[0]};
}
// Source explicitly says CRIT +dice, so the listed dice are rolled in addition
// to maximum ordinary hit damage, never maximized as part of that base.
for(const row of ([{id:'1136',name:'Scimitar',normal:7,crit:15,dice:{8:[4,4]}},
 {id:'1166',name:'Longsword',normal:12,crit:24,dice:{8:[4,4,4]}},
 {id:'899',name:'Staff',normal:12,crit:22,dice:{8:[4],6:[3,3]}}] as {id:string;name:string;normal:number;crit:number;dice:Record<number,number[]>}[])){
 test(`pass45-monster ${row.id} normal remains printed base; crit includes explicit extra and replays`,()=>{
  assert.equal(run(row.id,row.name,10,row.dice).loss,row.normal);
  const x=run(row.id,row.name,20,row.dice);assert.equal(x.loss,row.crit);
  assert.equal(x.events.filter(e=>e.body.type==='DamageApplied').length,1);
  assert.equal(x.events.filter(e=>e.body.type==='RollMade'&&e.body.kind==='critDice').length,1);
 });
}
test('pass45-monster homogeneous Akitani addition is one untyped damage roll and intake',()=>{
 const x=run('3547','Rabid Wolf Charge',15,{12:[4],8:[2]});assert.equal(x.loss,9);
 const ds=x.power.hit.filter(e=>e.kind==='damage');assert.equal(ds.length,1);assert.deepEqual(ds[0].damage.type,[]);assert.equal(ds[0].damage.dice,'1d12+3+1d8');
 assert.equal(x.events.filter(e=>e.body.type==='DamageApplied').length,1);
 assert.equal(run('3547','Rabid Wolf Charge',20,{12:[4],8:[2]}).loss,23);
 assert.equal(run('3547','Rabid Wolf Charge',15,{12:[4],8:[2]},5).loss,4,'resist-all applies once to this homogeneous roll');
});
test('pass45-monster missed additive hit and missed extra-crit attack deal zero',()=>{
 for(const [id,name] of [['3547','Rabid Wolf Charge'],['1136','Scimitar']]){const x=run(id,name,1,{12:[4],8:[2]});assert.equal(x.loss,0);assert.equal(x.events.filter(e=>e.body.type==='DamageApplied').length,0);}
});
test('pass45-monster existing reconciled total critical stays total',()=>{
 assert.equal(run('1007','Scimitar',20,{8:[4]}).loss,17);
});
test('pass45-monster mixed Knight packet keeps its types apart, never unioned',()=>{
 // pass69: the packet RUNS now - what this test has always guarded is the collapse, not the
 // silence. The base stays untyped and the printed 3 force rides the same hit as its own
 // typed quantity; one damage effect carrying 1d8+6+3 under a unioned force type is the
 // failure (RC223 "no type" + RC402 "otherwise noted"). See rules-compiler/pass69-pass44-runtime.md.
 const p=compiled('1000','War Pick').powers[0];const ds=p.hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'1d8+6');
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,[]);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.critDice,'1d8');
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.dice,'3');
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['force']);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.extra,true);
 assert.ok(p.notAutomated?.length,'mixed unsupported text remains diagnosed');
});
for(const expr of ['+1d8 while bloodied','+1d8 fire','1d8+11 while bloodied','1d8+11 fire']){
 test(`pass45-monster unknown/typed critical is not silently consumed: ${expr}`,()=>{
  const original=source('1136');const modified={...original,description:original.description.replace('(crit +1d8)',`(crit ${expr})`)};
  const p=compiled('1136','Scimitar',modified).powers[0];const d=p.hit.find(e=>e.kind==='damage');assert.ok(d&&d.kind==='damage');assert.equal(d.damage.critDice,undefined);assert.ok(p.notAutomated?.some(n=>n.includes(expr)));
 });
}
test('pass45-monster homogeneous prefix keeps later-appended unknown rider',()=>{
 const m=parseCompendiumMonster(source('3547'))!;const p=m.powers.find(p=>p.name==='Rabid Wolf Charge')!;p.hitEffect+=' The target enters an undefined phase.';
 const s=monsterSetupFrom(m,{id:'pass45-monster-suffix',pos:{x:3,y:3,elev:0}});assert.ok(s.powers.find(p=>p.name==='Rabid Wolf Charge')?.notAutomated?.some(n=>/undefined phase/.test(n)));
});
test('pass45-monster homogeneous damage retains unsupported critical qualifier diagnostic',()=>{
 const original=source('3547');const changed={...original,description:original.description.replace('1d12 + 3 plus 1d8 damage','1d12 + 3 plus 1d8 damage (crit +1d8 while bloodied)')};
 const p=compiled('3547','Rabid Wolf Charge',changed).powers[0];const d=p.hit.find(e=>e.kind==='damage');assert.ok(d&&d.kind==='damage');
 assert.equal(d.damage.dice,'1d12+3+1d8');assert.equal(d.damage.critDice,undefined);assert.ok(p.notAutomated?.some(n=>n.includes('+1d8 while bloodied')));
});
test('pass45-monster stale homogeneous metadata is not consumed',()=>{
 const m=parseCompendiumMonster(source('3547'))!;const p=m.powers.find(p=>p.name==='Rabid Wolf Charge')!;p.hitEffect='Only while bloodied: '+p.hitEffect;
 const out=monsterSetupFrom(m,{id:'pass45-monster-stale',pos:{x:3,y:3,elev:0}}).powers.find(p=>p.name==='Rabid Wolf Charge')!;
 assert.equal(out.hit.some(e=>e.kind==='damage'&&e.damage.dice==='1d12+3+1d8'),false);
});
