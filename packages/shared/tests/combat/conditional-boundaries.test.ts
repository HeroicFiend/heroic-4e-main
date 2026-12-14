import fs from 'node:fs';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseEffectText,predicateFrom} from '../../src/combat/effectText.js';
for(const text of [
 'If so, you regain 10 hit points.',
 `If ${'the secret sigil '.repeat(12)}is active, you regain 10 hit points.`,
 'If the secret sigil is active, you assume the guardian form of the oak sentinel until the end of the encounter.',
 'If no target is available, the attacker is knocked prone and takes 3d6 + 6 psychic damage.',
 'If the target bears the secret sigil, it takes 10 fire damage.',
 'While the target bears the secret sigil, it takes ongoing 5 fire damage (save ends).',
 'If the target is bloodied and bears the secret sigil, it takes 10 fire damage.',
 'If you are bloodied and wield the secret relic, you regain 10 hit points.'
])test(`unknown condition must not apply its body: ${text}`,()=>{
 const c=parseEffectText(text,{who:'hit'});assert.deepEqual(c.effects,[]);assert.ok(c.notAutomated.length);
});
test('compound predicate cannot degrade to its known half',()=>assert.equal(predicateFrom('the target is bloodied and bears the secret sigil'),null));
test('recognized bloodied predicate keeps its conditional body',()=>{
 const c=parseEffectText('If the target is bloodied, it takes 10 fire damage.',{who:'hit'});assert.deepEqual(c.notAutomated,[]);assert.equal(c.effects[0]?.kind,'when');
});
test('known compound predicates still compile both gates',()=>{
 const p=predicateFrom('you are bloodied and in beast form');assert.equal(p?.kind,'and');if(p?.kind==='and')assert.equal(p.all.length,2);
});

test('known effects before an unknown condition are preserved independently',()=>{
 const c=parseEffectText('The target takes 5 fire damage. If the secret sigil is active, the target takes 10 cold damage.',{who:'hit'});assert.equal(c.effects.length,1);assert.equal(c.effects[0]?.kind,'damage');assert.ok(c.notAutomated.length);
});
test("canonical Sinner's Slip does not apply its unavailable-target damage unconditionally",()=>{
 const row=JSON.parse(fs.readFileSync(new URL('./fixtures/duergar-blasphemer.json',import.meta.url),'utf8'));const p=compileMonster(parseCompendiumMonster(row.source)!).powers.find(p=>p.name==="Sinner's Slip")!;assert.deepEqual(p.hit,[]);assert.ok(p.notAutomated?.some(n=>n.includes('If no target is available')));
});
for(const hp of [40,100])test(`known bloodied gate evaluates at HP${hp} and replays`,()=>{
 const effects=parseEffectText('If the target is bloodied, it takes 10 fire damage.',{who:'effect'}).effects;const p=power({id:'conditional',name:'Conditional',action:'minor',area:{kind:'ranged',range:5},effect:effects});
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,hp,pos:{x:6,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:p.id,targetIds:['foe']});assert.equal(r.at('foe').hp,hp===40?30:100);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
