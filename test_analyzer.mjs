// Optional development checks: node test_analyzer.mjs. Node is not needed by users.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {test} from 'node:test';
import {fields, rc4, reassemble, inflate, terrain, readConnections, selectEntities, uniqueWorlds, extractMaps, markerGroups, wormholeTargets, MESSAGE_ID, decodeMessagePayload} from './analyzer.mjs';
const profile = JSON.parse(await readFile(new URL('profile.json',import.meta.url)));
const sample = await readFile(new URL('assets/example.pcap',import.meta.url));
const expected = JSON.parse(await readFile(new URL('assets/example-expected.json',import.meta.url)));
const bytes = (...items) => Uint8Array.from(items);

test('RC4 known vector and 64-bit protobuf integers', () => {
  assert.equal(Buffer.from(rc4(Buffer.from('Key'),Buffer.from('Plaintext'))).toString('hex'),'bbf316e8d940af0ad3');
  assert.equal(fields(bytes(8,128,128,128,128,128,128,128,128,16)).get(1),1n<<60n);
  assert.throws(()=>fields(bytes(10,5,1)),/截断/);
});
test('message IDs have one meaning and payload decoding keeps original bytes', () => {
  assert.deepEqual([MESSAGE_ID.SERVER_HANDSHAKE, MESSAGE_ID.CLIENT_HANDSHAKE, MESSAGE_ID.ENTER_ROOM_RESPONSE, MESSAGE_ID.WORLD_ENTITIES_INFO_NOTIFY], [503, 502, 79, 3342]);
  const key = Buffer.from('Key'), plain = bytes(8, 7);
  const decoded = decodeMessagePayload(new Map([[2, rc4(key, plain)]]), key);
  assert.deepEqual(decoded.bytes, plain);
  assert.equal(decoded.fields.get(1), 7);
  assert.throws(() => decodeMessagePayload(new Map(), key), /缺少加密负载/);
});
test('TCP reorder, matching overlaps, conflicts and gaps', () => {
  assert.equal(Buffer.from(reassemble(new Map([[103,Buffer.from('def')],[100,Buffer.from('abcd')],[102,Buffer.from('cdef')]]))).toString(),'abcdef');
  assert.throws(()=>reassemble(new Map([[100,Buffer.from('abcd')],[102,Buffer.from('XX')]])),/冲突/);
  assert.equal(Buffer.from(reassemble(new Map([[100,Buffer.from('ab')],[105,Buffer.from('late')]]))).toString(),'ab');
});
test('PCAP truncation and unsupported input reject', () => {
  assert.throws(()=>readConnections(sample.subarray(0,20)),/文件头/);
  assert.throws(()=>readConnections(sample.subarray(0,sample.length-1)),/截断/);
  assert.throws(()=>readConnections(new Uint8Array(24)),/经典 PCAP/);
});
test('Native deflate validates truncation; terrain and coordinates validate', async () => {
  const compressed=deflateSync(Buffer.from('map data'));
  assert.equal(Buffer.from(await inflate(compressed)).toString(),'map data');
  await assert.rejects(()=>inflate(compressed.subarray(0,compressed.length-2)));
  const raw=bytes(86,82,83,78,2,0,2,0,6,0,201,0,7,0,8,0);
  assert.deepEqual(Array.from(terrain(raw,profile).tiles),[6,201,7,8]);
  const withUnknown=new Uint8Array(raw); withUnknown[8]=163;
  assert.deepEqual(Array.from(terrain(withUnknown,profile).tiles),[163,201,7,8]);
  assert.throws(()=>terrain(raw.subarray(0,10),profile));
  assert.throws(()=>selectEntities({pigking:[{x:NaN,z:0}]},50,50,profile),/坐标无效/);
  assert.equal(selectEntities({pigking:[{x:0,z:0,exist:0}],frog:[{x:0,z:0}]},50,50,profile).selected.length,0);
});
test('Distinct rooms with same map id; re-entry keeps latest at first position', () => {
  const result=uniqueWorlds([{mapid:1,room_key:'a',value:1},{mapid:1,room_key:'b',value:2},{mapid:1,room_key:'a',value:3}]);
  assert.deepEqual(result.map(m=>[m.value,m.complete_visits]),[[3,2],[2,1]]);
  assert.equal(uniqueWorlds([{mapid:1},{mapid:1}]).length,2);
});
test('Synthetic end-to-end capture exactly matches Python terrain/entities/groups', async () => {
  const result=await extractMaps(sample,profile);
  assert.equal(result.map_count,2);
  result.maps.forEach((model,i)=>{
    for(const key of ['mapid','width','height'])assert.equal(model[key],expected[i][key]);
    const hash=createHash('sha256').update(JSON.stringify(Array.from(model.tiles))).digest('hex');
    assert.equal(hash,expected[i].tiles_json_sha256);
    // Keep the original Python fixture as a check of unchanged positions and grouping.
    const legacy = model.entities.filter(p=>!['moonbase','leif','waterplant','mandrake_planted','livingtree','dragonfly_spawner','antlion_spawner','crabking_spawner','moose_nesting_ground_sandbox','lightturret','panflute'].includes(p.prefab)).map(({id,target,...p}) => p.prefab === 'wormhole' || ['resource','boss'].includes(p.group) ? {...p,group:'poi'} : p);
    assert.deepEqual(legacy,expected[i].entities);
    assert.deepEqual(markerGroups(legacy),expected[i].markers);
    assert.equal(model.complete_visits,1);
    const moons=model.entities.filter(p=>p.prefab==='moonbase');
    assert.equal(moons.length,1); assert.equal(moons[0].label,'月台'); assert.equal(moons[0].group,'poi');
    assert.equal(markerGroups(model.entities.filter(p=>!['leif','waterplant','mandrake_planted','livingtree','dragonfly_spawner','antlion_spawner','crabking_spawner','moose_nesting_ground_sandbox','lightturret','panflute'].includes(p.prefab))).length,expected[i].markers.length+1);
    assert.equal(model.entities.filter(p=>p.prefab==='leif').length,10);
    assert.equal(model.entities.filter(p=>p.prefab==='waterplant_spawner_rough').length,0);
    assert.equal(model.entities.filter(p=>p.prefab==='mandrake_planted').length,4);
    assert.equal(model.entities.filter(p=>p.prefab==='livingtree').length,4);
    for (const prefab of ['dragonfly_spawner','antlion_spawner','crabking_spawner']) assert.equal(model.entities.filter(p=>p.prefab===prefab).length,1);
    assert.equal(model.entities.filter(p=>p.prefab==='moose_nesting_ground_sandbox').length,6);
    assert.equal(model.entities.filter(p=>p.prefab==='lightturret').length,2);
    assert.equal(model.entities.filter(p=>p.prefab==='panflute').length,2);
    assert.equal(wormholeTargets(model.entities).size,8);
    assert.equal(Object.hasOwn(model,'room_key'),false);
  });
  await assert.rejects(()=>extractMaps(sample.subarray(0,24),profile),/完整地图/);
});

test('wormhole IDs and targets survive selection without unrelated component data', () => {
  const selected = selectEntities({wormhole:[
    {id:11,x:0,z:0,data:{teleporter:{target:22},inventory:{secret:'omit'}}},
    {id:'22',x:4,z:0,data:{teleporter:{target:'011'}}},
    {id:33,x:8,z:0,exist:0,data:{teleporter:{target:11}}}
  ]},50,50,profile).selected;
  assert.equal(selected.length,2);
  assert.equal(selected[0].group,'wormhole');
  assert.equal(selected[0].id,'11'); assert.equal(selected[0].target,'22');
  assert.equal(selected[1].target,'11');
  assert.equal(Object.hasOwn(selected[0],'data'),false);
  assert.equal(wormholeTargets(selected).get(selected[0]),selected[1]);
  assert.equal(wormholeTargets(selected).get(selected[1]),selected[0]);
});

test('missing, one-way, self, duplicate and unsafe wormhole IDs never guess a link', () => {
  const hole=(id,target)=>({prefab:'wormhole',id,target});
  for (const holes of [
    [hole(undefined,undefined)], [hole(1,2)], [hole(1,2),hole(2,3)],
    [hole(1,1)], [hole(1,2),hole(1,2),hole(2,1)],
    [hole(Number.MAX_SAFE_INTEGER+1,2),hole(2,Number.MAX_SAFE_INTEGER+1)]
  ]) assert.equal(wormholeTargets(holes).size,0);
});
