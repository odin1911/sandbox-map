import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {worldType,categoriesForWorld,namesForWorld} from './map-categories.mjs';
const profile=JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
const code=(await readFile(new URL('app.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replace(/export /g,'');
class Element {
  constructor(tag,text=''){this.tag=tag;this.textContent=text;this.children=[];this.dataset={};this.classList={toggle:()=>false};}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(key,value){this[key]=value;}
  querySelectorAll(){return [];}
}
function database(){
  const stores=new Map([['history',new Map([['keep',{id:'keep'}]])],['results',new Map()]]);
  let version=1, fail=false;
  const db={objectStoreNames:{contains:k=>stores.has(k)},createObjectStore:k=>stores.set(k,new Map()),close(){},transaction(name){
    if(fail)throw new Error('storage unavailable');
    const tx={objectStore(){return {put(value){stores.get(name).set(value.key,structuredClone(value));queueMicrotask(()=>tx.oncomplete?.());},get(key){const r={};queueMicrotask(()=>{r.result=structuredClone(stores.get(name).get(key));r.onsuccess();});return r;}};}};return tx;
  }};
  return {stores,setFail:v=>{fail=v;},open(name,next){const r={result:db};queueMicrotask(()=>{if(next>version){r.onupgradeneeded();version=next;}r.onsuccess();});return r;}};
}
function app(db){
  const roots=new Map(),draws=[];
  const context=vm.createContext({document:{querySelector:key=>{if(!roots.has(key))roots.set(key,new Element('div'));return roots.get(key);},querySelectorAll:()=>[],createElement:tag=>new Element(tag),createTextNode:t=>new Element('text',t)},
    indexedDB:db,navigator:{userAgent:'test'},URL:{createObjectURL:()=>'',revokeObjectURL(){}},setTimeout:fn=>{queueMicrotask(fn);return 1;},clearTimeout(){},
    worldType,categoriesForWorld,namesForWorld,DATA_VERSION:11,DRAWING_VERSION:14,sourceLabel:()=>'',parseWarnings:()=>'',
    drawMap(model,p,index,selected){draws.push({type:model.worldType,selected:[...selected]});return {canvas:new Element('canvas'),markers:selected.length};},testProfile:profile});
  vm.runInContext(code+'\nprofile=testProfile;globalThis.api={loadCategoryPrefs,saveCategoryPrefs,showRecord};',context);
  return {api:context.api,roots,draws};
}
const plain=value=>JSON.parse(JSON.stringify(value));
const walk=node=>[node,...node.children.flatMap(walk)];
function record(){return {maps:['surface','cave'].map((worldType,i)=>({mapid:i,dimensions:[10,10],drawing:{worldType,entities:[],tiles:[],width:10,height:10},png:{},markers:1})),seconds:1,created:0,filename:'test',dataVersion:11,drawingVersion:14};}

test('world categories and descriptions separate surface and cave without changing input',()=>{
  assert.equal(worldType({entities:[{prefab:'cave_exit'}]}),'cave');
  assert.equal(worldType({entities:[{prefab:'multiplayer_portal'}]}),'surface');
  assert.equal(worldType({tiles:[13]}),'cave');
  assert.equal(worldType({worldType:'surface',tiles:[13]}),'surface');
  assert.ok(categoriesForWorld('cave').includes('ruins'));
  assert.ok(!categoriesForWorld('cave').includes('chess'));
  assert.ok(categoriesForWorld('surface').includes('cattail'));
  assert.ok(namesForWorld(profile,'cattail','surface').includes('香蒲'));
  assert.ok(categoriesForWorld('surface').includes('event'));
  assert.deepEqual(new Set(namesForWorld(profile,'event','surface')),new Set(['猴面包树','芦荟','龙舌兰','岩浆虫']));
  assert.ok(namesForWorld(profile,'poi','surface').includes('绿洲湖'));
  assert.ok(!namesForWorld(profile,'poi','cave').includes('绿洲湖'));
  assert.ok(namesForWorld(profile,'poi','cave').includes('远古伪科学站'));
});

test('store upgrade preserves history; independent empty selections survive reload; failures are reported',async()=>{
  const db=database(),a=app(db);
  assert.deepEqual(plain(await a.api.loadCategoryPrefs()),{surface:categoriesForWorld('surface'),cave:categoriesForWorld('cave')});
  assert.equal(db.stores.get('history').get('keep').id,'keep');
  assert.equal(await a.api.saveCategoryPrefs('surface',[]),true);
  assert.equal(await a.api.saveCategoryPrefs('cave',['ruins','unknown']),true);
  const b=app(db);assert.deepEqual(plain(await b.api.loadCategoryPrefs()),{surface:[],cave:['ruins']});
  db.setFail(true);assert.equal(await b.api.saveCategoryPrefs('cave',[]),false);
  assert.deepEqual(plain(await b.api.loadCategoryPrefs()),{surface:categoriesForWorld('surface'),cave:categoriesForWorld('cave')});
});

test('mixed history uses independent controls and redraws each world with its saved selection',async()=>{
  const db=database(),a=app(db);await a.api.saveCategoryPrefs('surface',[]);await a.api.saveCategoryPrefs('cave',['poi']);
  await a.api.showRecord(record(),true);
  assert.deepEqual(a.draws,[{type:'surface',selected:[]},{type:'cave',selected:['poi']}]);
  const nodes=walk(a.roots.get('#result')),surface=nodes.find(n=>n.id==='map-filters-surface'),cave=nodes.find(n=>n.id==='map-filters-cave');
  const controls=walk(surface).filter(n=>n.tag==='input');controls.find(n=>n.value==='poi').checked=true;
  a.draws.length=0;await surface.onchange();
  assert.deepEqual(a.draws,[{type:'surface',selected:['poi']}]);
  assert.equal(walk(cave).find(n=>n.tag==='input'&&n.value==='poi').checked,true);
  assert.deepEqual(plain(await app(db).api.loadCategoryPrefs()),{surface:['poi'],cave:['poi']});
  // Cached images may reflect older selections, even when current preferences are all selected.
  await a.api.saveCategoryPrefs('surface',categoriesForWorld('surface'));a.draws.length=0;
  await a.api.showRecord(record(),true);assert.equal(a.draws[0].selected.length,categoriesForWorld('surface').length);
});

test('old drawing history identifies newly selected entities as missing',async()=>{
  const a=app(database()),old=record();old.dataVersion=7;
  await a.api.showRecord(old,true);
  assert.ok(walk(a.roots.get('#result')).some(node=>node.textContent?.includes('海草刷新点、巨鸟祭坛和饼干切割机刷新点需重新选择原 PCAP')));
  assert.ok(walk(a.roots.get('#result')).some(node=>node.textContent?.includes('旧地下历史未保存蟾蜍帽的状态')));
});
