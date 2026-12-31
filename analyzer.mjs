// Browser port of the verified PCAP/protocol parser. No network calls.
const LIMIT = 64 * 1024 * 1024;
const EMPTY = new Uint8Array();
export const MESSAGE_ID = Object.freeze({
  ENTER_ROOM_RESPONSE: 79,
  CLIENT_HANDSHAKE: 502,
  SERVER_HANDSHAKE: 503,
  WORLD_ENTITIES_INFO_NOTIFY: 3342
});
export function requireValue(ok, message) { if (!ok) throw new Error(message); }
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const hex = bytes => Array.from(bytes, v => v.toString(16).padStart(2, '0')).join('');
const increment = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };

export function fields(bytes) {
  requireValue(bytes instanceof Uint8Array, '协议字段不是字节数据');
  let pos = 0;
  function uint() {
    let result = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      requireValue(pos < bytes.length, 'protobuf 数据截断');
      const b = bytes[pos++]; result |= BigInt(b & 127) << shift;
      if (!(b & 128)) return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : result;
    }
    throw new Error('protobuf varint 过长');
  }
  const result = new Map();
  while (pos < bytes.length) {
    const tag = uint(); requireValue(typeof tag === 'number' && tag >= 8, 'protobuf 字段编号无效');
    const number = Math.floor(tag / 8), wire = tag % 8;
    if (wire === 0) result.set(number, uint());
    else {
      requireValue([1, 2, 5].includes(wire), '不支持的 protobuf wire type');
      const length = wire === 2 ? uint() : wire === 1 ? 8 : 4;
      requireValue(typeof length === 'number' && pos + length <= bytes.length, 'protobuf 字段截断');
      result.set(number, bytes.subarray(pos, pos + length)); pos += length;
    }
  }
  return result;
}

export function* frames(bytes) {
  const data = view(bytes); let pos = 0;
  while (pos + 4 <= bytes.length) {
    const size = data.getUint32(pos, true) & 0x7fffffff;
    requireValue(size <= LIMIT, '消息长度不符合已验证协议');
    if (pos + 4 + size > bytes.length) break;
    const message = fields(bytes.subarray(pos + 4, pos + 4 + size));
    message.offset = pos; yield message; pos += 4 + size;
  }
}

export function reassemble(segments) {
  requireValue(segments.size > 0, 'TCP 流为空');
  const sorted = [...segments].sort((a, b) => a[0] - b[0]);
  const start = sorted[0][0]; let size = 0, used = 0;
  for (const [sequence, bytes] of sorted) {
    if (sequence - start > size) break;
    size = Math.max(size, sequence - start + bytes.length); used++;
    requireValue(size <= LIMIT, 'TCP 流超出本地大小限制');
  }
  const result = new Uint8Array(size); let filled = 0;
  for (const [sequence, bytes] of sorted.slice(0, used)) {
    const offset = sequence - start, overlap = Math.min(filled - offset, bytes.length);
    requireValue(equal(result.subarray(offset, offset + overlap), bytes.subarray(0, overlap)), 'TCP 重传内容冲突');
    result.set(bytes.subarray(overlap), offset + overlap); filled = Math.max(filled, offset + bytes.length);
  }
  return result;
}

export function readConnections(bytes) {
  requireValue(bytes.length >= 24, 'PCAP 文件头不完整');
  const magic = hex(bytes.subarray(0, 4));
  requireValue(['d4c3b2a1', 'a1b2c3d4', '4d3cb2a1', 'a1b23c4d'].includes(magic), '仅支持经典 PCAP；请关闭 PCAPNG');
  const little = magic === 'd4c3b2a1' || magic === '4d3cb2a1', data = view(bytes);
  const link = data.getUint32(20, little);
  requireValue([1, 101, 228].includes(link), '仅支持 Ethernet 或原始 IPv4 PCAP');
  const connections = new Map(), epochs = new Map(), syns = new Map();
  let pos = 24, packetIndex = 0;
  while (pos < bytes.length) {
    requireValue(pos + 16 <= bytes.length, 'PCAP 包头截断，请先停止抓包');
    const captured = data.getUint32(pos + 8, little), original = data.getUint32(pos + 12, little); pos += 16;
    requireValue(captured <= LIMIT && pos + captured <= bytes.length, 'PCAP 包截断或长度异常');
    const packet = bytes.subarray(pos, pos + captured); pos += captured; packetIndex++;
    let offset = 0;
    if (link === 1) {
      if (packet.length < 34) continue;
      offset = 14; let type = view(packet).getUint16(12);
      while ([0x8100, 0x88a8].includes(type) && packet.length >= offset + 4) {
        type = view(packet).getUint16(offset + 2); offset += 4;
      }
      if (type !== 0x0800) continue;
    }
    const ip = packet.subarray(offset);
    if (ip.length < 20 || ip[0] >> 4 !== 4 || ip[9] !== 6) continue;
    requireValue(captured === original, '客户端 TCP 包被 snaplen 截断');
    const id = view(ip), total = id.getUint16(2), ih = (ip[0] & 15) * 4;
    requireValue(ih >= 20 && ih <= total && total <= ip.length, 'IPv4 包长度无效');
    requireValue((id.getUint16(6) & 0x3fff) === 0, '暂不支持 IPv4 分片');
    requireValue(total >= ih + 20, 'TCP 包头截断');
    const source = ip.subarray(12, 16).join('.'), dest = ip.subarray(16, 20).join('.');
    const sport = id.getUint16(ih), dport = id.getUint16(ih + 2), sequence = id.getUint32(ih + 4);
    const th = (ip[ih + 12] >> 4) * 4;
    requireValue(th >= 20 && th <= total - ih, 'TCP 包头长度无效');
    const endpoints = [[source, sport], [dest, dport]].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]);
    const pair = JSON.stringify(endpoints), incoming = dest === endpoints[0][0] && dport === endpoints[0][1], flags = ip[ih + 13];
    if ((flags & 2) && !(flags & 16) && syns.get(pair) !== sequence) {
      epochs.set(pair, (epochs.get(pair) ?? -1) + 1); syns.set(pair, sequence);
    }
    const key = `${pair}/${epochs.get(pair) ?? 0}`;
    if (!connections.has(key)) connections.set(key, {incoming: new Map(), outgoing: new Map(), incomingPackets: new Map(), outgoingPackets: new Map()});
    const connection = connections.get(key), payload = ip.subarray(ih + th, total);
    if (payload.length) {
      const bucket = connection[incoming ? 'incoming' : 'outgoing'], seq = (sequence + ((flags & 2) ? 1 : 0)) >>> 0;
      const old = bucket.get(seq), overlap = Math.min(old?.length || 0, payload.length);
      requireValue(!old || equal(old.subarray(0, overlap), payload.subarray(0, overlap)), 'TCP 同序号内容冲突');
      if (!old || old.length < payload.length) bucket.set(seq, payload);
      const packets = connection[incoming ? 'incomingPackets' : 'outgoingPackets'];
      if (!packets.has(seq)) packets.set(seq, packetIndex);
    }
  }
  return [...connections.values()];
}

export function rc4(key, bytes) {
  requireValue(key?.length, '缺少会话密钥');
  const s = Uint8Array.from({length: 256}, (_, i) => i); let j = 0;
  for (let i = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  const result = new Uint8Array(bytes.length); let i = 0; j = 0;
  for (let p = 0; p < bytes.length; p++) {
    i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]];
    result[p] = bytes[p] ^ s[(s[i] + s[j]) & 255];
  }
  return result;
}

export function modPow(base, exponent, modulus) {
  let result = 1n; base %= modulus;
  while (exponent > 0n) { if (exponent & 1n) result = result * base % modulus; exponent >>= 1n; base = base * base % modulus; }
  return result;
}
function inverse(a, modulus) {
  let b = modulus, x = 1n, y = 0n;
  while (b) { const q = a / b; [a, b] = [b, a % b]; [x, y] = [y, x - q * y]; }
  requireValue(a === 1n, '握手参数不可逆'); return (x % modulus + modulus) % modulus;
}
function discreteLog(base, value, modulus, order) {
  const step = BigInt(Math.floor(Math.sqrt(Number(order))) + 1), lookup = new Map(); let current = 1n;
  for (let j = 0n; j < step; j++) { if (!lookup.has(current)) lookup.set(current, j); current = current * base % modulus; }
  const factor = inverse(modPow(base, step, modulus), modulus); current = value;
  for (let i = 0n; i <= step; i++) {
    if (lookup.has(current)) {
      const result = i * step + lookup.get(current);
      if (result < order && modPow(base, result, modulus) === value) return result;
    }
    current = current * factor % modulus;
  }
  throw new Error('握手参数不符合当前协议配置');
}
export function sessionKey(serverBody, clientBody, profile) {
  const fromBytes = bytes => { requireValue(bytes instanceof Uint8Array, '缺少握手参数'); return BigInt('0x' + (hex(bytes) || '0')); };
  const p = BigInt(profile.modulus), g = BigInt(profile.generator), server = fromBytes(fields(serverBody).get(1)), client = fromBytes(fields(clientBody).get(1));
  requireValue(server > 1n && server < p && client > 1n && client < p, '握手公钥范围异常');
  let order = BigInt(profile.group_exponent);
  for (const f of profile.order_factors) { const factor = BigInt(f); while (order % factor === 0n && modPow(g, order / factor, p) === 1n) order /= factor; }
  let remaining = order, exponent = 0n;
  for (const f of profile.order_factors) {
    const factor = BigInt(f); let power = 1n;
    while (remaining % factor === 0n) { remaining /= factor; power *= factor; }
    if (power === 1n) continue;
    const residue = discreteLog(modPow(g, order / power, p), modPow(server, order / power, p), p, power), rest = order / power;
    exponent += residue * rest * inverse(rest, power);
  }
  requireValue(remaining === 1n && modPow(g, exponent % order, p) === server, '会话握手校验失败');
  let value = modPow(client, exponent % order, p).toString(16); if (value.length % 2) value = '0' + value;
  return Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
}

export function sessionKeyFromFrames(incoming, outgoing, profile) {
  const serverBody = incoming.find(message => message.get(3) === MESSAGE_ID.SERVER_HANDSHAKE)?.get(2);
  let clientBody;
  for (const message of outgoing) {
    if (message.get(3) === MESSAGE_ID.CLIENT_HANDSHAKE) { clientBody = message.get(2); break; }
  }
  return sessionKey(serverBody, clientBody, profile);
}

export function decodeMessagePayload(message, key) {
  const payload = message.get(2);
  requireValue(payload instanceof Uint8Array, '消息缺少加密负载');
  const bytes = rc4(key, payload);
  return {bytes, fields: fields(bytes)};
}

export async function inflate(bytes) {
  requireValue(bytes instanceof Uint8Array, '压缩内容格式错误');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks = []; let total = 0;
  try {
    while (true) { const {done, value} = await reader.read(); if (done) break; total += value.length; requireValue(total <= LIMIT, '压缩内容解压后超过限制'); chunks.push(value); }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  const output = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}
export function terrain(raw, profile) {
  requireValue(raw.length >= 8 && hex(raw.subarray(0, 4)) === '5652534e', '地形头不符合当前版本');
  const data = view(raw), width = data.getUint16(4, true), height = data.getUint16(6, true);
  requireValue(width * height > 0 && width * height <= 4000000 && raw.length >= 8 + 2 * width * height, '地形尺寸或长度异常');
  const tiles = new Uint16Array(width * height);
  // Allow unmapped terrain IDs (e.g. new cave/event tiles) so render.mjs falls back to its default color.
  for (let i = 0; i < tiles.length; i++) tiles[i] = raw[8 + 2 * i];
  return {width, height, tiles};
}
function wormholeId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  if (typeof value === 'string' && /^[0-9]{1,20}$/.test(value) && BigInt(value) > 0n) return BigInt(value).toString();
  return null;
}

const TELEPORTER_PREFABS = new Set(['wormhole', 'tentacle_pillar_hole', 'tentacle_pillar']);

export function wormholeTargets(entities) {
  const holes = entities.filter(p => TELEPORTER_PREFABS.has(p.prefab)), byId = new Map(), duplicates = new Set(), targets = new Map();
  for (const hole of holes) {
    const id = wormholeId(hole.id);
    if (!id) continue;
    if (byId.has(id)) duplicates.add(id);
    byId.set(id, hole);
  }
  for (const hole of holes) {
    const id = wormholeId(hole.id), targetId = wormholeId(hole.target), target = byId.get(targetId);
    if (id && target && id !== targetId && !duplicates.has(id) && !duplicates.has(targetId) && wormholeId(target.target) === id) targets.set(hole, target);
  }
  return targets;
}

// shortcut: terrain IDs are verified on cave map 1943; compare another cave before generalizing.
const ATRIUM_TILES = new Set([16, 18, 22]);
export function atriumRegion(model) {
  const {width, height, tiles, entities} = model;
  if (!Number.isInteger(width) || !Number.isInteger(height) || tiles?.length !== width * height || !Array.isArray(entities)) return null;
  const gates = entities.filter(p => p.prefab === 'atrium_gate');
  if (gates.length !== 1) return null;
  const cell = p => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return -1;
    const x = Math.floor(p.x / 4 + Math.floor(width / 2)), z = Math.floor(p.z / 4 + Math.floor(height / 2));
    return x >= 0 && x < width && z >= 0 && z < height ? z * width + x : -1;
  };
  const gate = gates[0], start = cell(gate);
  if (start < 0 || !ATRIUM_TILES.has(tiles[start])) return null;
  const cells = new Uint8Array(tiles.length), pending = [start]; cells[start] = 1;
  for (let head = 0; head < pending.length; head++) {
    const index = pending[head], x = index % width, z = Math.floor(index / width);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
      const next = nz * width + nx;
      if (!cells[next] && ATRIUM_TILES.has(tiles[next])) { cells[next] = 1; pending.push(next); }
    }
  }
  const holes = entities.filter(p => p.prefab === 'tentacle_pillar_hole' && cells[cell(p)]);
  const innerHole = holes.length === 1 ? holes[0] : null;
  const pair = innerHole ? wormholeTargets(entities).get(innerHole) : null;
  const outerHole = pair && (pair.prefab === 'tentacle_pillar_hole' || pair.prefab === 'tentacle_pillar') ? pair : null;
  return {cells, tileCount: pending.length, gate, innerHole, outerHole};
}

export function selectEntities(entities, width, height, profile) {
  requireValue(entities && !Array.isArray(entities) && typeof entities === 'object' && Object.values(entities).every(Array.isArray), '实体数据不是预期字典结构');
  const oasisPoem = Object.keys(entities).some(prefab => prefab.includes('sandboxsummer'));
  const selected = [], missing = {};
  for (const [prefab, rule] of Object.entries(profile.selected)) {
    if (rule.activity === 'oasis_poem' && !oasisPoem) continue;
    for (const entity of entities[prefab] || []) {
      requireValue(entity && typeof entity === 'object' && !Array.isArray(entity), '实体记录格式异常');
      if (entity.exist !== undefined && entity.exist !== 1 && entity.exist !== true) continue;
      if (!Object.hasOwn(entity, 'x') || !Object.hasOwn(entity, 'z')) { increment(missing, prefab); continue; }
      const {x, z} = entity;
      requireValue(typeof x === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(z), '实体坐标无效');
      requireValue(x / 4 + Math.floor(width / 2) >= 0 && x / 4 + Math.floor(width / 2) < width && z / 4 + Math.floor(height / 2) >= 0 && z / 4 + Math.floor(height / 2) < height, '实体坐标超出地形范围');
      const point = {prefab, label: rule.label, group: rule.group, x, z};
      if (rule.kind) point.kind = rule.kind;
      if (rule.cluster) point.cluster = rule.cluster;
      if (prefab === 'toadstool_cap' && Number.isInteger(entity.data?.state)) point.toadstool_state = entity.data.state;
      if (TELEPORTER_PREFABS.has(prefab)) {
        const id = wormholeId(entity.id), target = wormholeId(entity.data?.teleporter?.target);
        if (id) point.id = id;
        if (target) point.target = target;
      }
      selected.push(point);
    }
  }
  return {selected, missing};
}
export function uniqueWorlds(models) {
  const rooms = new Map();
  models.forEach((model, index) => {
    const key = JSON.stringify([model.room_key || ['entry', index], model.mapid]);
    rooms.set(key, {...model, complete_visits: (rooms.get(key)?.complete_visits || 0) + 1});
  });
  return [...rooms.values()];
}

export async function extractMaps(bytes, profile, progress = () => {}) {
  const started = performance.now(), maps = [], diagnostics = {};
  const connections = readConnections(bytes);
  connections.push(...connections.map(c => ({incoming: c.outgoing, outgoing: c.incoming, incomingPackets: c.outgoingPackets, outgoingPackets: c.incomingPackets})));
  for (const [ci, connection] of connections.entries()) {
    if (!connection.incoming.size) continue;
    const incoming = []; let active = null;
    try { for (const message of frames(reassemble(connection.incoming))) incoming.push(message); }
    catch (_) { increment(diagnostics, '非协议或不完整TCP流尾部'); }
    if (!incoming.some(m => m.get(3) === MESSAGE_ID.ENTER_ROOM_RESPONSE)) continue;
    progress(`正在解析连接 ${ci + 1}/${connections.length}…`);
    try {
      const key = sessionKeyFromFrames(incoming, frames(reassemble(connection.outgoing)), profile);
      for (const [index, message] of incoming.entries()) {
        const mid = message.get(3); if (mid !== MESSAGE_ID.ENTER_ROOM_RESPONSE && mid !== MESSAGE_ID.WORLD_ENTITIES_INFO_NOTIFY) continue;
        const {fields: body} = decodeMessagePayload(message, key);
        if (mid === MESSAGE_ID.ENTER_ROOM_RESPONSE) {
          if (active?.mapid > 0) increment(diagnostics, '沙盒缺少完整实体响应');
          active = null; if ((body.get(1) || 0) !== 0) continue;
          increment(diagnostics, '成功进房响应');
          const world = fields(body.get(6) || EMPTY); if (!world.get(6)?.length) { increment(diagnostics, '进房响应未包含tiles'); continue; }
          const raw = await inflate(world.get(6)), map = terrain(raw, profile);
          let header = Infinity; for (const seq of connection.incoming.keys()) header = Math.min(header, seq);
          header += message.offset; let received = Infinity;
          for (const [seq, payload] of connection.incoming) if (seq <= header && header < seq + payload.length) received = Math.min(received, connection.incomingPackets.get(seq));
          requireValue(Number.isFinite(received), '进房响应顺序无法确定');
          active = {...map, mapid: body.get(11) || 0, room_key: body.get(3)?.length ? hex(body.get(3)) : null, source_order: [received, index]};
        } else if (active) {
          const raw = body.get(2)?.length ? await inflate(body.get(2)) : body.get(1) || EMPTY;
          const entities = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(raw));
          const {selected, missing} = selectEntities(entities, active.width, active.height, profile);
          active.entities = selected; active.missing_coordinates = missing; maps.push(active); active = null;
        }
      }
    } catch (_) { increment(diagnostics, '地图会话缺握手或协议校验失败'); }
    if (active?.mapid > 0) increment(diagnostics, '沙盒缺少完整实体响应');
  }
  requireValue(maps.length, '没有得到完整地图。请先开始抓包，再启动游戏并进入沙盒。诊断：' + JSON.stringify(diagnostics));
  maps.sort((a, b) => a.source_order[0] - b.source_order[0] || a.source_order[1] - b.source_order[1]);
  const targets = uniqueWorlds(maps.filter(m => m.mapid > 0));
  requireValue(targets.length, '抓包中没有完整沙盒；家园和过渡场景不出图。');
  for (const map of targets) delete map.room_key;
  return {maps: targets, map_count: targets.length, diagnostics, parse_seconds: (performance.now() - started) / 1000};
}

export function markerGroups(entities) {
  const groupedKinds = ['chess', 'waterplant', 'cattail', 'event', 'treeguard', 'cavecamp', 'npc'];
  const isGroupedNpc = p => p.group === 'npc' && p.kind === 'cluster';
  const result = entities.filter(p => !groupedKinds.includes(p.group) || (p.group === 'npc' && !isGroupedNpc(p))).map(p => ({...p}));
  for (const [kind, distance] of [['chess', 32], ['waterplant', 48], ['cattail', 48], ['event', 48], ['treeguard', 32], ['cavecamp', 32], ['npc', 32]]) {
    const pending = entities.filter(p => p.group === kind && (kind !== 'npc' || isGroupedNpc(p))).map(p => ({...p}));
    if (kind !== 'chess') pending.sort((a, b) => a.prefab.localeCompare(b.prefab) || a.x - b.x || a.z - b.z);
    while (pending.length) {
      const group = [pending.shift()];
      const maxDistance = kind === 'npc' && group[0].cluster === 'spiderden' ? 96 : distance;
      for (const p of [...pending]) {
        if (kind === 'npc' ? p.cluster !== group[0].cluster : kind !== 'chess' && p.prefab !== group[0].prefab) continue;
        if (group.every(q => Math.hypot(p.x - q.x, p.z - q.z) <= maxDistance)) { group.push(p); pending.splice(pending.indexOf(p), 1); }
      }
      const label = group.length > 1 ? (kind === 'chess' ? `棋盘 · ${group.length} 座雕像` : `${group[0].label} ×${group.length}`) : group[0].label;
      result.push({label, group: kind, ...(group[0].kind ? {kind: group[0].kind} : {}), ...(group[0].cluster ? {cluster: group[0].cluster} : {}), x: group.reduce((sum, p) => sum + p.x, 0) / group.length, z: group.reduce((sum, p) => sum + p.z, 0) / group.length, members: group});
    }
  }
  const order = {chess: 0, part: 1, poi: 2, entry: 3, variant: 4, wormhole: 5, treeguard: 6, waterplant: 7, cattail: 8, resource: 9, boss: 10, turret: 11, panflute: 12, ruins: 13, cavecamp: 14, event: 15, npc: 16};
  return result.sort((a, b) => order[a.group] - order[b.group] || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) || a.x - b.x || a.z - b.z);
}
