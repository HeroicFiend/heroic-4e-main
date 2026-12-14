import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower,stageLinesFrom} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner} from './harness.js';
import {pcRecoverySentence,parsePcRecoveryText} from '../../src/combat/pcRecoveryText.js';
import type {EncounterSetup,Command,AbilityKey} from '../../src/combat/types.js';
const rows=readFileSync(new URL('./fixtures/pass45-pc-recovery.jsonl',import.meta.url),'utf8').trim().split('\n').map(l=>JSON.parse(l));
const source=(id:string)=>rows.find(r=>r.id===id).source;
const abilities={str:18,con:16,dex:12,int:10,wis:10,cha:14};
function compiled(id:string,effect?:string,changes:Partial<typeof abilities>={}){
 const s=source(id),f=s.fields;
 return compilePcPower({id:s.id,name:s.name,level:s.level,usage:s.powerUsage,actionType:s.actionType,attackType:s.attackType,
 rangeLine:s.attackType,keywords:s.keywords,className:s.className,target:f.Target??null,attackLine:f.Attack??f['Primary Attack']??null,
 hitLine:f.Hit??null,missLine:f.Miss??null,effectLine:effect??f.Effect??null,requirementLine:f.Requirement??null,
 ...stageLinesFrom(f),computedAttackBonus:f.Attack?6:null,computedDamageExpression:null,targetDefense:null},
 {level:s.level??1,abilities:{...abilities,...changes},weaponDieExpr:'1d8'});
}
function scenario(id:string,effect?:string,changes:Partial<typeof abilities>={}){
 const c=compiled(id,effect,changes);
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
 pc('hero',{controller:'player:pc',initiativeBonus:30,level:source(id).level,abilities:{...abilities,...changes},maxHp:80,hp:30,powers:[c.def]}),
 pc('ally',{initiativeBonus:10,pos:{x:3,y:2,elev:0},abilities:{...abilities,cha:20},maxHp:80,hp:30,powers:[]}),
 monster('foe',{initiativeBonus:0,pos:{x:7,y:2,elev:0},maxHp:100,defenses:{ac:10,fort:10,ref:10,will:10},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {r,setup,c};
}
function replay(s:ReturnType<typeof scenario>){const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);
 const commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(rep.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));
 assert.deepEqual(rep.state,s.r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);}
test('source Body Adjustment rolls d12 and uses caster Charisma, preserves HP/surges, spends encounter use',()=>{
 const s=scenario('ID_FMP_POWER_11102');s.r.die(12,11);const surges=s.r.at('ally').surges;
 const command:Command={type:'UsePower',actorId:'hero',powerId:s.c.def.id,targetIds:['ally']};
 s.r.do(command);assert.equal(s.r.at('ally').tempHp,13);assert.equal(s.r.at('hero').tempHp,0);assert.equal(s.r.at('ally').hp,30);
 assert.equal(s.r.at('ally').surges,surges);assert.deepEqual(s.c.notAutomated,[]);
 s.r.endTurn();s.r.untilTurn('hero');assert.equal(s.r.tryDo(command).legality.legal,false);replay(s);
});
test('held-out source Unstoppable rolls both d6 and adds Constitution once; temporary HP does not stack',()=>{
 const s=scenario('ID_FMP_POWER_1119');s.r.die(6,2,5);
 s.r.do({type:'SetHp',actorId:'host',targetId:'hero',hp:30,tempHp:4});
 s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});assert.equal(s.r.at('hero').tempHp,10);assert.equal(s.r.at('hero').hp,30);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.c.def.id)?.expended,true);assert.deepEqual(s.c.notAutomated,[]);replay(s);
});
for(const hit of [false,true])test(`source Thunder Wyrm's Jaws recovery on ${hit?'hit':'miss'} only`,()=>{
 const s=scenario('ID_FMP_POWER_3176');s.r.d20(hit?10:1);s.r.die(8,2,3,4);s.r.die(6,5);
 s.r.do({type:'Attack',actorId:'hero',powerId:s.c.def.id,targetIds:['foe']});
 assert.equal(s.r.at('hero').tempHp,hit?9:0);assert.equal(s.r.at('foe').hp,hit?89:100);assert.equal(s.r.at('hero').hp,30);replay(s);
});
for(const con of [8,10,20])test(`recovery uses signed Constitution modifier ${con}`,()=>{
 const s=scenario('ID_FMP_POWER_1119',undefined,{con});s.r.die(6,1,2);
 s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});assert.equal(s.r.at('hero').tempHp,3+Math.floor((con-10)/2));replay(s);
});
test('unknown recovery suffix remains diagnostic',()=>{
 const c=compiled('ID_FMP_POWER_1119','You gain temporary hit points equal to 2d6 + your Constitution modifier, but only while in moonlight.');
 assert.ok(c.notAutomated.length>0);
});
test('source random table Chaotic Defense remains diagnostic, not an unconditional recovery template',()=>{
 // 0.8.351 (O-GRAMMAR-A item 8): the d4's rows are read now (row 1 is this recovery formula, row 4 is rows 1-3), so the
 // card no longer has notes; the heal is still never an unconditional top-level packet — it lives in the table's rows.
 const c=compiled('ID_FMP_POWER_3202');
 assert.ok(!c.def.effect.some(e=>e.kind==='heal'&&e.dice==='2d6'&&e.ability==='cha'));
 const t=c.def.effect.find(e=>e.kind==='rollTable') as Extract<typeof c.def.effect[number],{kind:'rollTable'}>|undefined;
 assert.ok(t&&t.rows[0].effects?.some(e=>e.kind==='heal'&&e.dice==='2d6'&&e.ability==='cha'));
});

const abilityWords:Record<AbilityKey,string>={str:'Strength',con:'Constitution',dex:'Dexterity',int:'Intelligence',wis:'Wisdom',cha:'Charisma'};
for(const [key,word] of Object.entries(abilityWords))for(const score of [6,18])test(`generic formula ${word} ${score} resolves through commands`,()=>{
 const s=scenario('ID_FMP_POWER_1119',`You gain temporary hit points equal to 2d6 + your ${word} modifier.`,{[key]:score});
 s.r.die(6,2,5);s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});
 assert.equal(s.r.at('hero').tempHp,7+Math.floor((score-10)/2));replay(s);
});
test('recovery cannot create negative temporary HP',()=>{
 const s=scenario('ID_FMP_POWER_1119','You gain temporary hit points equal to 1d6 + your Constitution modifier.',{con:2});
 s.r.die(6,1);s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});assert.equal(s.r.at('hero').tempHp,0);replay(s);
});
test('source Prayer of Two Paths secondary healing keeps the die and caster ability',()=>{
 const c=compiled('ID_FMP_POWER_3275');
 assert.ok(c.def.secondary?.hit.some(e=>e.kind==='heal'&&e.who==='self'&&e.dice==='1d6'&&e.ability==='cha'&&!e.asTempHp));
});
test('HP recovery clause from Prayer heals caster, spends no surge, and replays',()=>{
 const line=source('ID_FMP_POWER_3275').fields[' Hit'].split(', and ')[1];
 const s=scenario('ID_FMP_POWER_1119',line);s.r.die(6,4);const surges=s.r.at('hero').surges;
 s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});assert.equal(s.r.at('hero').hp,36);assert.equal(s.r.at('hero').tempHp,0);
 assert.equal(s.r.at('hero').surges,surges);replay(s);
});
test('Bolstering Stride preserves preceding movement diagnostics while fixing the recovery packet',()=>{
 const c=compiled('ID_FMP_POWER_4341');assert.ok(c.def.effect.some(e=>e.kind==='heal'&&e.dice==='2d8'&&e.ability==='con'));
 assert.ok(c.notAutomated.length>0,'unresolved movement must not be called automated');
});
for(const suffix of [', but only while in moonlight.',' + your Wisdom modifier.',' or your Charisma modifier.',' whenever the target deals damage.'])test(`unknown formula guard: ${suffix}`,()=>{
 assert.equal(pcRecoverySentence('You gain temporary hit points equal to 2d6 + your Constitution modifier'+suffix),null);
});
for(const text of ['If you are bloodied, you gain temporary hit points equal to 2d6 + your Constitution modifier.',
 'Whenever you hit, you gain temporary hit points equal to 2d6 + your Constitution modifier.',
 'Roll a d4 to determine the effect. You gain temporary hit points equal to 2d6 + your Constitution modifier.'])test(`no unconditional extraction: ${text.split(',')[0]}`,()=>{
 const r=parsePcRecoveryText(text,{who:'effect'});assert.ok(!r.effects.some(e=>e.kind==='heal'&&e.dice==='2d6'&&e.ability==='con'));
});
test('existing flat heal and following save stay in order around a new recovery packet',()=>{
 const r=parsePcRecoveryText('You regain 3 hit points. You gain temporary hit points equal to 2d6 + your Constitution modifier. You make a saving throw.',{who:'effect'});
 assert.deepEqual(r.effects.map(e=>e.kind),['heal','heal','save']);assert.deepEqual(r.notAutomated,[]);
});
