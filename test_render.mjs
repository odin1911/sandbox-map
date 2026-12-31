import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {visibleMarkers, drawMap, renderMap} from './render.mjs';

const [sample] = JSON.parse(await readFile(new URL('assets/example-expected.json', import.meta.url)));
const entities = sample.entities;

test('default selection keeps every marker without changing drawing data', () => {
  const before = structuredClone(entities);
  const all = visibleMarkers(entities);
  assert.equal(all.length, sample.markers.length);
  assert.deepEqual(entities, before);
  assert.equal(new Set(all.map(p => p.marker)).size, all.length);
});

test('chess switch includes both boards and parts', () => {
  const all = visibleMarkers(entities), chess = visibleMarkers(entities, ['chess']);
  assert.ok(chess.some(p => p.group === 'chess'));
  assert.ok(chess.some(p => p.group === 'part'));
  assert.deepEqual(chess, all.filter(p => ['chess','part'].includes(p.group)));
});

test('each other switch filters independently and preserves marker numbers', () => {
  const all = visibleMarkers(entities);
  for (const group of ['variant','poi','wormhole','entry','resource','boss']) {
    assert.deepEqual(visibleMarkers(entities,[group]), all.filter(p => p.group === group));
  }
  assert.deepEqual(visibleMarkers(entities,[]), []);
});

test('old history wormholes are separate from landmarks without missing-link labels', () => {
  const holes = visibleMarkers(entities,['wormhole']);
  assert.equal(holes.length,entities.filter(p=>p.prefab==='wormhole').length);
  assert.ok(holes.every(p=>p.group==='wormhole' && p.label==='虫洞' && !p.partnerMarker));
  assert.ok(visibleMarkers(entities,['poi']).every(p=>p.prefab!=='wormhole'));
});

test('paired wormholes show stable reciprocal destination marker numbers', () => {
  const holes = [
    {prefab:'wormhole',group:'wormhole',label:'虫洞',id:'2',target:'1',x:20,z:0},
    {prefab:'wormhole',group:'wormhole',label:'虫洞',id:'1',target:'2',x:0,z:0}
  ];
  const marked = visibleMarkers(holes,['wormhole']);
  assert.deepEqual(marked.map(p=>[p.marker,p.partnerMarker,p.label]),[
    ['W-A1','W-A2','虫洞 ↔ W-A2'],['W-A2','W-A1','虫洞 ↔ W-A1']
  ]);
  assert.deepEqual(visibleMarkers([...holes].reverse(),['wormhole']),marked);
  assert.deepEqual(visibleMarkers(holes,[]),[]);
  assert.equal(holes[0].label,'虫洞');
  assert.equal(marked[0].color,marked[1].color);
  assert.equal(marked[0].pairGroup,'A');
});

test('preview does not encode PNG; PNG rendering releases the canvas on success and failure', async () => {
  const previousDocument = globalThis.document, canvases = [];
  let encodes = 0, fail = false;
  globalThis.document = {createElement() {
    const context = {fillRect(){},fillText(){},drawImage(){},putImageData(){},
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})};
    const canvas = {width:0,height:0,getContext:()=>context,toBlob(callback,type) {
      encodes++; assert.equal(type,'image/png'); callback(fail ? null : new Blob(['png'],{type}));
    }};
    canvases.push(canvas); return canvas;
  }};
  try {
    const model = {mapid:1,width:2,height:2,tiles:new Uint16Array([1,1,1,1]),entities:[]};
    const profile = {palette:{1:'#123456'}};
    const preview = drawMap(model,profile,1,[]);
    assert.equal(encodes,0); assert.ok(preview.canvas.width>1); assert.equal(preview.markers,0);
    const exported = await renderMap(model,profile,1,[]);
    assert.equal(encodes,1); assert.equal(exported.png.type,'image/png');
    assert.equal(canvases[2].width,1); assert.equal(canvases[2].height,1);
    fail = true;
    await assert.rejects(renderMap(model,profile,1,[]),/无法导出图片/);
    assert.equal(canvases[4].width,1); assert.equal(canvases[4].height,1);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('pair colors and group labels stay distinct from chess and unpaired wormholes',()=>{
  const holes=Array.from({length:6},(_,i)=>({prefab:'wormhole',group:'wormhole',label:'虫洞',id:String(i+1),target:String(i%2 ? i : i+2),x:i*8,z:0}));
  const input=[...holes,{prefab:'wormhole',group:'wormhole',label:'虫洞',x:90,z:0},{prefab:'sculpture',group:'chess',label:'棋盘',x:0,z:40}];
  const all=visibleMarkers(input),paired=all.filter(p=>p.pairGroup);
  assert.equal(new Set(all.map(p=>p.marker)).size,all.length);
  assert.equal(new Set(paired.map(p=>p.color)).size,3);
  for(const group of ['A','B','C']) {const pair=paired.filter(p=>p.pairGroup===group);assert.equal(pair.length,2);assert.equal(pair[0].color,pair[1].color);}
  assert.deepEqual(visibleMarkers(input,['wormhole']),all.filter(p=>p.group==='wormhole'));
  assert.equal(all.find(p=>p.x===90).label,'虫洞');
});


test('sea weed grouping preserves every position, bounds clusters and keeps treeguards separately switchable', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const input = selectEntities({leif:[{x:0,z:0},{x:4,z:0}],waterplant_spawner_rough:[{x:0,z:80},{x:10,z:80},{x:100,z:80}],waterplant:[{x:0,z:80}],cattail_plant:[{x:0,z:120},{x:4,z:120},{x:8,z:120},{x:12,z:120},{x:16,z:120},{x:20,z:120}],roc_altar:[{x:40,z:0}],cookiecutter_spawner:[{x:60,z:0}],bullkelp_plant:[{x:0,z:0}]},100,100,profile).selected;
  const before = structuredClone(input), all = visibleMarkers(input);
  const trees = visibleMarkers(input,['treeguard']), weeds = visibleMarkers(input,['waterplant']), cattails = visibleMarkers(input,['cattail']);
  assert.equal(trees.length,1); assert.equal(trees[0].members.length,2); assert.equal(weeds.length,2);
  assert.ok(trees.every(p=>p.label==='树人守卫 ×2' && p.marker.startsWith('T')));
  assert.equal(weeds.flatMap(p=>p.members).length,3);
  assert.ok(weeds.some(p=>p.label==='海草刷新点 ×2'));
  assert.equal(cattails.length,1); assert.equal(cattails[0].label,'香蒲 ×6'); assert.equal(cattails[0].members.length,6);
  assert.ok(!input.some(p=>p.prefab==='waterplant'));
  assert.equal(input.find(p=>p.prefab==='roc_altar')?.label,'巨鸟祭坛');
  assert.equal(input.find(p=>p.prefab==='cookiecutter_spawner')?.label,'饼干切割机刷新点');
  for(const p of weeds) for(const a of p.members) for(const b of p.members) assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<=48);
  assert.deepEqual(weeds,all.filter(p=>p.group==='waterplant'));
  assert.deepEqual(cattails,all.filter(p=>p.group==='cattail'));
  assert.deepEqual(visibleMarkers([...input].reverse()),all);
  assert.deepEqual(input,before); assert.equal(new Set(all.map(p=>p.marker)).size,all.length);
  assert.equal(visibleMarkers(entities,['treeguard','waterplant']).length,0);
  assert.equal(visibleMarkers([{prefab:'waterplant',group:'waterplant',label:'海草',x:0,z:80}],['waterplant']).length,1);
});

test('activity entities have an independent switch and same-prefab clustering', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const input = selectEntities({
    baobab:[{x:0,z:0},{x:4,z:0}], springaloe:[{x:80,z:0}], oasis_cactus:[{x:0,z:80}],
    lavae_sandbox_summer:[{x:120,z:0}], cactus:[{x:0,z:0}]
  },100,100,profile).selected;
  const activities = visibleMarkers(input,['event']);
  assert.deepEqual(new Set(activities.map(p=>p.label)),new Set(['猴面包树 ×2','芦荟','龙舌兰','岩浆虫']));
  assert.ok(activities.every(p=>p.marker.startsWith('A')));
  assert.ok(!input.some(p=>p.prefab==='cactus'));
  assert.deepEqual(visibleMarkers(input,[]),[]);
});

test('Oasis Poem NPC markers are activity-only and distinguish kinds', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const selected = selectEntities({
    catcooman_sandboxsummer_1:[{x:0,z:0}], catcooman_house01:[{x:4,z:0},{x:8,z:0}], spiderden:[{x:20,z:0},{x:24,z:0}],
    moletrader_sandboxsummer_1_point:[{x:100,z:0}]
  },100,100,profile).selected;
  const markers = visibleMarkers(selected,['npc']);
  assert.deepEqual(new Set(markers.map(p=>`${p.label}:${p.kind}`)),new Set(['猫人农夫:entity','猫人建筑聚集区 ×2:cluster','鼹鼠商人点:point','蜘蛛巢 ×2:cluster']));
  assert.ok(markers.every(p=>p.marker.startsWith('N')));
  assert.equal(selectEntities({catcooman_house01:[{x:4,z:0}]},100,100,profile).selected.length,0);
});

test('toadstool state highlights the observed spawn and leaves unknown states as candidates', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const selected = selectEntities({toadstool_cap:[
    {x:0,z:0,exist:1,data:{state:2}},
    {x:8,z:0,exist:1},
    {x:16,z:0,exist:1,data:{state:'2'}}
  ]},100,100,profile).selected;
  assert.deepEqual(selected.map(p=>p.toadstool_state),[2,undefined,undefined]);
  const marked = visibleMarkers(selected,['boss']);
  assert.equal(marked.find(p=>p.x===0).label,'毒菌蟾蜍出现点');
  assert.ok(marked.filter(p=>p.x!==0).every(p=>p.label==='毒菌蟾蜍候选点'));
  assert.equal(visibleMarkers(selected,[]).length,0);
  assert.equal(visibleMarkers([{prefab:'toadstool_cap',label:'毒菌蟾蜍',group:'boss',x:0,z:0}],['boss'])[0].label,'毒菌蟾蜍候选点');
});


test('resource switch includes seven prefabs, migrates old landmarks and keeps other categories intact', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const prefabs = ['chester_eyebone','stagehand','statueglommer','walrus_camp','mandrake_planted','resurrectionstone','livingtree'];
  const input = selectEntities(Object.fromEntries([...prefabs,'pigking','moonbase','leif'].map((name,i)=>[name,[{x:i*4,z:0}]])),100,100,profile).selected;
  const old = input.map(p=>prefabs.includes(p.prefab)?{...p,group:'poi'}:p), before = structuredClone(old);
  const all = visibleMarkers(input), resources = visibleMarkers(input,['resource']);
  assert.deepEqual(new Set(resources.map(p=>p.prefab)),new Set(prefabs));
  assert.ok(resources.every(p=>p.group==='resource' && p.marker.startsWith('R')));
  assert.deepEqual(visibleMarkers(old,['resource']),resources); assert.deepEqual(old,before);
  assert.deepEqual(visibleMarkers(input,['poi']).map(p=>p.prefab).sort(),['moonbase','pigking']);
  assert.deepEqual(resources,all.filter(p=>p.group==='resource')); assert.equal(new Set(all.map(p=>p.marker)).size,all.length);
  assert.ok(visibleMarkers(entities,['resource']).every(p=>!['mandrake_planted','livingtree'].includes(p.prefab)));
});


test('boss switch migrates landmarks while oasis remains a landmark in new and old records', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const prefabs = ['giantflower_sandbox','beequeenhive_sandbox','oasislake','dragonfly_spawner','antlion_spawner','crabking_spawner','moose_nesting_ground_sandbox'];
  const raw = Object.fromEntries([...prefabs,'pigking','chester_eyebone'].map((name,i)=>[name,[{x:i*4,z:0}]]));
  raw.oasislake=[{x:172.06,z:-27.94}]; raw.antlion_spawner=[{x:180,z:-96}];
  const input = selectEntities(raw,353,353,profile).selected, old=input.map(p=>prefabs.includes(p.prefab)?{...p,group:'poi'}:p), before=structuredClone(old);
  const all=visibleMarkers(input), bosses=visibleMarkers(input,['boss']);
  assert.equal(bosses.length,6); assert.deepEqual(new Set(bosses.map(p=>p.prefab)),new Set(prefabs.filter(p=>p!=='oasislake')));
  assert.ok(bosses.every(p=>p.group==='boss' && p.marker.startsWith('B')));
  assert.deepEqual(visibleMarkers(old,['boss']),bosses); assert.deepEqual(old,before);
  assert.deepEqual(new Set(visibleMarkers(input,['poi']).map(p=>p.prefab)),new Set(['pigking','oasislake']));
  const oldBoss = input.map(p=>p.prefab==='oasislake'?{...p,group:'boss'}:p), oldBefore=structuredClone(oldBoss);
  assert.deepEqual(visibleMarkers(oldBoss),all); assert.deepEqual(oldBoss,oldBefore);
  assert.deepEqual(visibleMarkers(input,['resource']).map(p=>p.prefab),['chester_eyebone']);
  assert.deepEqual(bosses,all.filter(p=>p.group==='boss')); assert.equal(new Set(all.map(p=>p.marker)).size,all.length);
  const oasis=all.find(p=>p.prefab==='oasislake'),antlion=bosses.find(p=>p.prefab==='antlion_spawner');
  assert.notEqual(oasis.marker,antlion.marker); assert.equal(oasis.x,172.06); assert.equal(antlion.z,-96);
  assert.ok(visibleMarkers(entities,['boss']).every(p=>['giantflower_sandbox','beequeenhive_sandbox'].includes(p.prefab)));
});


for (const [prefab,group,label,prefix] of [['lightturret','turret','眼球炮塔','L'],['panflute','panflute','排箫','F']]) {
  test(`${prefab} has a separate switch and old records do not invent it`, async () => {
    const {selectEntities} = await import('./analyzer.mjs');
    const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
    const input=selectEntities({[prefab]:[{x:0,z:0},{x:4,z:0},{x:8,z:0,exist:0}],pigking:[{x:20,z:0}]},100,100,profile).selected;
    const before=structuredClone(input), all=visibleMarkers(input), selected=visibleMarkers(input,[group]);
    assert.equal(selected.length,2); assert.ok(selected.every(p=>p.prefab===prefab && p.label===label && p.marker.startsWith(prefix)));
    assert.deepEqual(selected,all.filter(p=>p.group===group)); assert.deepEqual(input,before);
    assert.deepEqual(visibleMarkers(input,['poi']).map(p=>p.prefab),['pigking']);
    assert.equal(visibleMarkers(entities,[group]).length,0);
  });
}

test('cave ruins, cavecamp clustering and tentacle teleporter pairing work independently', async () => {
  const {selectEntities} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const input = selectEntities({
    pandoraschest: [{x: 0, z: 0}],
    bishop_nightmare: [{x: 20, z: 0}],
    rabbithouse: [{x: 40, z: 0}, {x: 48, z: 0}],
    monkeybarrel: [{x: 44, z: 4}],
    tentacle_pillar_hole: [
      {id: 101, x: -40, z: 0, data: {teleporter: {target: 102}}},
      {id: 102, x: 80, z: 0, data: {teleporter: {target: 101}}},
    ],
  }, 200, 200, profile).selected;
  const ruins = visibleMarkers(input, ['ruins']);
  assert.equal(ruins.length, 2);
  assert.ok(ruins.every(p => p.marker.startsWith('U')));
  const camps = visibleMarkers(input, ['cavecamp']);
  assert.equal(camps.length, 2);
  assert.equal(camps.find(p => p.members[0].prefab === 'rabbithouse').members.length, 2);
  assert.equal(camps.find(p => p.members[0].prefab === 'monkeybarrel').members.length, 1);
  assert.ok(camps.every(p => p.marker.startsWith('K')));
  const holes = visibleMarkers(input, ['wormhole']);
  assert.equal(holes.length, 2);
  assert.equal(holes[0].partnerMarker, holes[1].marker);
  assert.equal(holes[1].partnerMarker, holes[0].marker);
});

test('atrium terrain identifies one inner tentacle and its reciprocal outer end', async () => {
  const {extractMaps, atriumRegion} = await import('./analyzer.mjs');
  const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
  const [cave] = (await extractMaps(await readFile(new URL('assets/example-cave.pcap',import.meta.url)),profile)).maps;
  const region = atriumRegion(cave);
  assert.equal(region.tileCount,580);
  assert.deepEqual([region.gate.x,region.gate.z],[190,-490]);
  assert.deepEqual([region.innerHole.x,region.innerHole.z],[224,-294]);
  assert.deepEqual([region.outerHole.x,region.outerHole.z],[-132,520]);
  const marked = visibleMarkers(cave.entities,['boss','wormhole'],region);
  assert.equal(marked.find(p=>p.atriumRole==='gate').label,'远古大门');
  const inner=marked.find(p=>p.atriumRole==='inner'),outer=marked.find(p=>p.atriumRole==='outer');
  assert.match(inner.label,/中庭大触手 ↔/); assert.match(outer.label,/对应大触手 ↔/);
  assert.equal(inner.partnerMarker,outer.marker); assert.equal(outer.partnerMarker,inner.marker);
  assert.equal(marked.filter(p=>p.atriumRole).length,3);
  const withoutPair={...cave,entities:cave.entities.map(p=>p===region.innerHole?{...p,target:undefined}:p)};
  const unmatched=atriumRegion(withoutPair);
  assert.ok(unmatched.innerHole); assert.equal(unmatched.outerHole,null);
  assert.equal(atriumRegion({...cave,entities:cave.entities.filter(p=>p!==region.gate)}),null);
  const previousDocument=globalThis.document,stroked=[],images=[];
  globalThis.document={createElement(){const context={fillRect(){},strokeRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},closePath(){},fill(){},arc(){},drawImage(){},fillText(){},strokeText:s=>stroked.push(s),measureText(s){const size=Number(this.font.split('px')[0]);return {width:[...s].reduce((n,ch)=>n+(/[\u4e00-\u9fff]/.test(ch)?size:size*.55),0)};},putImageData:p=>images.push(p),createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})};return {width:0,height:0,getContext:()=>context};}};
  try {
    assert.ok(drawMap(cave,profile,1,['boss','wormhole']).markers>0);
    for(const label of ['远古大门','中庭大触手','对应大触手']) assert.ok(stroked.some(text=>text.includes(label)));
    const x=Math.floor(region.gate.x/4+Math.floor(cave.width/2)),z=Math.floor(region.gate.z/4+Math.floor(cave.height/2));
    const pixel=((cave.height-1-z)*cave.width+x)*4;
    assert.notEqual(images[0].data[pixel],parseInt(profile.palette[18].slice(1,3),16));
  } finally { if(previousDocument===undefined) delete globalThis.document; else globalThis.document=previousDocument; }
});
