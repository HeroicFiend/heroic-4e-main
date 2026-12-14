import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileFeature} from '../../src/combat/compileFeature.js';
const ctx={level:21,abilities:{str:4,con:3,dex:2,int:1,wis:5,cha:4}};
function compile(text:string){return compileFeature({id:'test',name:'Unconditional immunity fixture',kind:'classFeature',text},ctx);}
for(const type of ['fear','charm','poison','fire','slowed','blinded'])test(`standing ${type} immunity`,()=>{
 const c=compile(`You are immune to ${type}.`);assert.deepEqual(c.immune,[type]);assert.deepEqual(c.notAutomated,[]);
});
for(const text of ['You are immune to fear effects.','You gain immunity to fear effects.','You have immunity to fear.'])test(text,()=>assert.deepEqual(compile(text).immune,['fear']));
for(const text of [
 'You are immune to fear until the end of your next turn.',
 'While you are bloodied, you are immune to fear effects.',
 'Allies adjacent to you are immune to fear effects.',
 'You are immune to fire damage from your own powers.',
 'You are immune to fear effects except those from dragons.',
 'You are immune to diseases of your level or lower.',
])test(`not a permanent self immunity: ${text}`,()=>assert.deepEqual(compile(text).immune??[],[]));

const fixtures=JSON.parse(fs.readFileSync(new URL('./fixtures/standing-immunity.json',import.meta.url),'utf8')) as Array<{id:string;name:string;text:string}>;
for(const f of fixtures)test(`canonical immunity: ${f.name}`,()=>{
 const c=compileFeature({...f,kind:'classFeature'},ctx);
 assert.ok(c.immune?.length);assert.ok(c.immune?.every(t=>['fear','charm','blinded','slowed'].includes(t)));
});
