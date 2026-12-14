// pass69 review follow-up: the corpus's MAJORITY additive spelling, "<base> damage
// plus <N> <type> damage", which the first cut of the reader missed because it took
// the FIRST "damage" as the end of the clause. Real import -> compile -> engine, on
// frozen source rows. Reach measurement: rules-compiler/pass69-pass44-corpus.mjs;
// receipt: rules-compiler/pass69-pass44-runtime.md.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {encounter,pc,runner,evs} from './harness.js';

const rows=readFileSync(new URL('./fixtures/pass69-mixed-damage.jsonl',import.meta.url),'utf8')
 .trim().split('\n').map(x=>JSON.parse(x));
const source=(name:string)=>rows.find(r=>r.source.description.includes(name))!.source;

function compiled(monster:string,power:string,mutate?:(d:string)=>string){
 const row=source(monster);
 const src=mutate?{...row,description:mutate(row.description)}:row;
 const m=parseCompendiumMonster(src)!;
 assert.equal(m.name,monster);
 const s=monsterSetupFrom(m,{id:'pass69-mixed-attacker',pos:{x:2,y:2,elev:0},controller:'brain'});
 s.initiativeBonus=100;s.powers=s.powers.filter(p=>p.name===power);
 assert.equal(s.powers.length,1,`${monster}/${power} compiled once`);
 return s;
}

/** One attack, one target, forced dice; returns the hit points actually lost. */
function run(monster:string,power:string,natural:number,dice:Record<number,number[]>,resist:Array<{type:string;value:number}>=[],origin?:{x:number;y:number},targetAt={x:3,y:2}){
 const attacker=compiled(monster,power);
 const r=runner(encounter({combatants:[attacker,
  pc('pass69-mixed-target',{pos:{...targetAt,elev:0},maxHp:300,initiativeBonus:0,resist})]}));
 r.start();r.d20(natural);
 for(const [size,values] of Object.entries(dice)) r.die(Number(size),...values);
 const events=r.do({type:'Attack',actorId:attacker.id,powerId:attacker.powers[0].id,targetIds:['pass69-mixed-target'],...(origin?{origin}:{})});
 return {loss:300-r.at('pass69-mixed-target').hp,events,power:attacker.powers[0]};
}

// "1d8+6 damage plus 1d6 lightning damage" — 10 untyped and 4 lightning, not 14
// lightning. Merged, resist 10 lightning left 4; read as printed it leaves 10.
test('pass69 Copper Guard Spear keeps the untyped base out of the lightning rider',()=>{
 const ds=compiled('Copper Guard','Spear').powers[0].hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'1d8+6');
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,[]);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.dice,'1d6');
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['lightning']);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.extra,true);
});

test('pass69 Copper Guard Spear: 4+6 untyped plus 4 lightning is 14, one intake',()=>{
 const x=run('Copper Guard','Spear',15,{8:[4],6:[4]});
 assert.equal(x.loss,14);
 assert.equal(evs(x.events,'DamageApplied').length,1);
});

test('pass69 Copper Guard Spear vs resist 10 lightning: the base 10 survives',()=>{
 // The legacy merge typed all 14 lightning and left 4. The printed reading absorbs
 // only the 4 lightning; nothing reaches the untyped base.
 assert.equal(run('Copper Guard','Spear',15,{8:[4],6:[4]},[{type:'lightning',value:10}]).loss,10);
});

test('pass69 Copper Guard Spear vs resist 10 all: one subtraction across the hit',()=>{
 // RC224 adjudication (pass69): an entry applies ONCE to the pool its type covers.
 assert.equal(run('Copper Guard','Spear',15,{8:[4],6:[4]},[{type:'all',value:10}]).loss,4);
});

// A dragon breath whose two quantities are BOTH typed, differently:
// "1d8+6 fire damage plus 1d8 + 6 necrotic damage".
test('pass69 dragon breath keeps two differently typed quantities apart',()=>{
 const ds=compiled('Abyssal Elder Gold Dragon','Breath Weapon').powers[0].hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,['fire']);
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['necrotic']);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'1d8+6');
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.dice,'1d8+6');
});

test('pass69 dragon breath vs resist 20 fire: only the fire half is absorbed',()=>{
 // 1d8=4 twice: 10 fire and 10 necrotic. resist 20 fire covers 10 of the 20.
 // Close blast 5, top-left square: the dragon is Huge, so its space is (2,2)-(4,4)
 // and the template has to start clear of it.
 const blast={x:5,y:2},far={x:7,y:3};
 assert.equal(run('Abyssal Elder Gold Dragon','Breath Weapon',15,{8:[4,4]},[],blast,far).loss,20);
 assert.equal(run('Abyssal Elder Gold Dragon','Breath Weapon',15,{8:[4,4]},[{type:'fire',value:20}],blast,far).loss,10);
});

// The reader must never shorten a printed critical it cannot reconcile into a number.
test('pass69 an unreconcilable printed critical is diagnosed, not mis-scored',()=>{
 const knight=JSON.parse(readFileSync(new URL('./fixtures/pass44-damage-knight-accordant.json',import.meta.url),'utf8'));
 // max(1d8+6) is 14; a printed total of 1d8+99 reconciles with nothing.
 const src={...knight.source,description:knight.source.description.replace('critical 1d8+14 plus 3 force','critical 1d8+99 plus 3 force')};
 const m=parseCompendiumMonster(src)!;
 const p=monsterSetupFrom(m,{id:'pass69-mixed-crit',pos:{x:2,y:2,elev:0}}).powers.find(x=>x.name==='War Pick')!;
 const ds=p.hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2,'the normal damage still runs');
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.critDice,undefined,'no crit dice were invented');
 assert.ok((p.notAutomated??[]).some(n=>/1d8\+99/.test(n)),'the printed clause is reported verbatim');
});

test('pass69 a printed critical whose types do not match its base is diagnosed',()=>{
 const knight=JSON.parse(readFileSync(new URL('./fixtures/pass44-damage-knight-accordant.json',import.meta.url),'utf8'));
 const src={...knight.source,description:knight.source.description.replace('critical 1d8+14 plus 3 force','critical 1d8+14 plus 3 fire')};
 const m=parseCompendiumMonster(src)!;
 const p=monsterSetupFrom(m,{id:'pass69-mixed-crit-type',pos:{x:2,y:2,elev:0}}).powers.find(x=>x.name==='War Pick')!;
 assert.equal(p.hit.filter(e=>e.kind==='damage')[0]?.kind==='damage'&&p.hit.filter(e=>e.kind==='damage')[0].damage.critDice,undefined);
 assert.ok((p.notAutomated??[]).some(n=>/fire/.test(n)),'the mismatched type is reported, never dropped');
});

// Re-review: the separator is printed "damage, plus" as often as "damage plus" - 26 of
// the 34 rows still merging after the first widening had a COMMA. The importer's own
// cleanup strips it off hitEffect, so the packet's saved span and the rejoined live
// text no longer match byte for byte either; both halves are fixed here.
test('pass69 Spitting Troll Claw: a comma before "plus" is punctuation, not a boundary',()=>{
 const ds=compiled('Spitting Troll','Claw').powers[0].hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'1d6+5');
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,[]);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.dice,'1d6');
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['poison']);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.extra,true);
});

test('pass69 Spitting Troll Claw: 4+5 untyped plus 4 poison, and resist 10 poison leaves 9',()=>{
 assert.equal(run('Spitting Troll','Claw',18,{6:[4,4]}).loss,13);
 assert.equal(run('Spitting Troll','Claw',18,{6:[4,4]},[{type:'poison',value:10}]).loss,9);
});

// Owner follow-up: an ATTACK-roll qualifier printed ahead of the damage clause. The
// reader used to stop dead on it and drop the whole base into the legacy merge - for
// the Death Knights that is an epic monster swinging a wrong number. The qualifier is
// the attack's text, so it is reported against the attack, never silently dropped.
// None of these three rows prints a critical line.
test('pass69 Deva Seer: a parenthetical attack rider does not eat the damage clause',()=>{
 const p=compiled('Deva Seer','Quarterstaff').powers[0];
 const ds=p.hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'1d8');
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,[]);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.critDice,undefined);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.dice,'1d8');
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['radiant']);
 assert.ok((p.notAutomated??[]).some(n=>/\+15 on opportunity attacks/.test(n)),'the attack qualifier is carried, not dropped');
});

test('pass69 Deva Seer runtime: 4 untyped plus 4 radiant, and resist 10 radiant leaves 4',()=>{
 assert.equal(run('Deva Seer','Quarterstaff',19,{8:[4,4]}).loss,8);
 assert.equal(run('Deva Seer','Quarterstaff',19,{8:[4,4]},[{type:'radiant',value:10}]).loss,4);
});

test('pass69 Kor-Karnaar Valiant Strike: the epic base is no longer typed necrotic',()=>{
 const p=compiled('Kor-Karnaar, Death Knight','Valiant Strike').powers[0];
 const ds=p.hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'2d8+17');
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,[]);
 assert.equal(ds[1].kind==='damage'&&ds[1].damage.dice,'5');
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['necrotic']);
 assert.ok((p.notAutomated??[]).some(n=>/\+1 bonus to the attack roll/.test(n)));
});

test('pass69 Kor-Karnaar runtime: 25 untyped plus 5 necrotic, and resist 10 necrotic leaves 25',()=>{
 // The legacy merge typed all 30 necrotic and left 20 against resist 10.
 assert.equal(run('Kor-Karnaar, Death Knight','Valiant Strike',19,{8:[4,4]}).loss,30);
 assert.equal(run('Kor-Karnaar, Death Knight','Valiant Strike',19,{8:[4,4]},[{type:'necrotic',value:10}]).loss,25);
});

test('pass69 the same qualifier printed with a semicolon instead of brackets',()=>{
 const p=compiled('Death Knight (Dragonborn Paladin)','Valiant Strike').powers[0];
 const ds=p.hit.filter(e=>e.kind==='damage');
 assert.equal(ds.length,2);
 assert.equal(ds[0].kind==='damage'&&ds[0].damage.dice,'2d8+16');
 assert.deepEqual(ds[0].kind==='damage'&&ds[0].damage.type,[]);
 assert.deepEqual(ds[1].kind==='damage'&&ds[1].damage.type,['necrotic']);
 assert.ok((p.notAutomated??[]).some(n=>/\+1 bonus to the attack roll/.test(n)));
});

test('pass69 a leading parenthetical that could ITSELF be damage is never stepped over',()=>{
 // The guard: no dice expression and no "damage" inside the clause, or the reader
 // would be starting mid-damage and scoring only part of the printed hit.
 const knight=JSON.parse(readFileSync(new URL('./fixtures/pass44-damage-knight-accordant.json',import.meta.url),'utf8'));
 const src={...knight.source,description:knight.source.description.replace('1d8+6 plus 3 force damage','(1d8+6 damage) plus 3 force damage')};
 const m=parseCompendiumMonster(src)!;
 const p=m.powers.find(x=>x.name==='War Pick')!;
 assert.equal(p.hitDamagePacket,undefined,'the clause holds damage, so it is not a qualifier');
});
