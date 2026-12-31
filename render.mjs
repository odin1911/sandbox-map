import {atriumRegion, markerGroups, requireValue, wormholeTargets} from './analyzer.mjs?v=20261231-oasis-spider';

const resourcePrefabs = new Set(["chester_eyebone", "stagehand", "statueglommer", "walrus_camp", "mandrake_planted", "resurrectionstone", "livingtree", "hutch_fishbowl", "grotto_pool_big"]);

const bossPrefabs = new Set(["giantflower_sandbox", "beequeenhive_sandbox", "dragonfly_spawner", "antlion_spawner", "crabking_spawner", "moose_nesting_ground_sandbox", "toadstool_cap", "atrium_gate", "minotaur_ruinsrespawner_inst", "lamassu_spawner"]);

export {worldType, categoriesForWorld} from './map-categories.mjs?v=20261231-oasis-spider';

// shortcut: only the observed state 2 is highlighted; verify other states with another real cave capture.
const activeToadstool = p => p.prefab === 'toadstool_cap' && p.toadstool_state === 2;
const eventColor = p => (p.prefab === 'lavae_sandbox_summer' || p.members?.[0]?.prefab === 'lavae_sandbox_summer') ? '#f07854' : '#83d26b';
const npcColor = p => ({entity: '#e5a4ff', point: '#ffd166', cluster: '#7ed957'}[p.kind || p.members?.[0]?.kind] || '#e5a4ff');
const atriumLabels = {inner: '中庭大触手', outer: '对应大触手'};

export function visibleMarkers(entities, categories = ['chess', 'variant', 'poi', 'wormhole', 'entry', 'treeguard', 'waterplant', 'cattail', 'event', 'resource', 'boss', 'turret', 'panflute', 'ruins', 'cavecamp'], atrium = null) {
  const counts = {};
  const tagged = entities.map(p => p === atrium?.gate ? {...p, atriumRole:'gate'} : p === atrium?.innerHole ? {...p, atriumRole:'inner'} : p === atrium?.outerHole ? {...p, atriumRole:'outer'} : p);
  const markers = markerGroups(tagged.map(p => p.prefab === 'oasislake' ? {...p, group:'poi'} : bossPrefabs.has(p.prefab) ? {...p, group:'boss'} : resourcePrefabs.has(p.prefab) ? {...p, group:'resource'} : p.prefab === 'wormhole' ? {...p, group:'wormhole'} : p)).map(p => {
    counts[p.group] = (counts[p.group] || 0) + 1;
    return {...p, label: atriumLabels[p.atriumRole] || (p.prefab === 'toadstool_cap' ? (activeToadstool(p) ? '毒菌蟾蜍出现点' : '毒菌蟾蜍候选点') : p.label), marker: {chess: 'C', part: 'P', poi: 'S', entry: 'E', variant: 'M', wormhole:'W', treeguard:'T', waterplant:'H', cattail:'Q', event:'A', resource:'R', boss:'B', turret:'L', panflute:'F', ruins:'U', cavecamp:'K', npc:'N'}[p.group] + counts[p.group]};
  });
  const targets = wormholeTargets(markers);
  const pairColors = ['#8ec5ff','#ffa66b','#c9a0ff','#8be0a4','#ff94c2','#eee083','#75dcdf','#efb9a5'];
  const groupName = n => (n >= 26 ? groupName(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + n % 26);
  let pair = 0;
  for (const p of markers) {
    const target = targets.get(p);
    if (!target || p.pairGroup) continue;
    const name = groupName(pair), color = pairColors[pair % pairColors.length]; pair++;
    Object.assign(p, {marker:`W-${name}1`,pairGroup:name,color});
    Object.assign(target, {marker:`W-${name}2`,pairGroup:name,color});
  }
  return markers.filter(p => categories.includes(p.group === 'part' ? 'chess' : p.group)).map(p =>
    targets.has(p) ? {...p, partnerMarker:targets.get(p).marker, label:`${p.label} ↔ ${targets.get(p).marker}`} : p);
}

export function drawMap(model, profile, index, categories) {
  const atrium = atriumRegion(model), markers = visibleMarkers(model.entities, categories, atrium), w = model.width, h = model.height;
  const showAtrium = atrium && (categories === undefined || categories.includes('boss'));
  requireValue(markers.length <= 200, '重点超过 200 个，请减少标记类型');
  const bg = '#101d29', fg = '#e7eff3', muted = '#aac0cd', ocean = '#264c60';
  const scale = 1412 / Math.max(w, h), pw = Math.round(w * scale), ph = Math.round(h * scale);
  const left = 65, top = 155, columns = Math.max(1, Math.floor(pw / 350));
  const legendTop = top + ph + 35, height = legendTop + (markers.length ? 52 + Math.ceil(markers.length / columns) * 34 : 0) + 85;
  const canvas = document.createElement('canvas'); canvas.width = left + pw + left; canvas.height = height;
  const ctx = canvas.getContext('2d'); requireValue(ctx, '浏览器不支持 Canvas 2D 绘图');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const tiles = document.createElement('canvas'); tiles.width = w; tiles.height = h;
  const tileContext = tiles.getContext('2d'), pixels = tileContext.createImageData(w, h);
  const colors = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const index = (h - 1 - y) * w + x, value = model.tiles[index];
    if (!colors.has(value)) {
      const code = profile.palette[value] || (value >= 201 ? ocean : '#8b8b8b');
      colors.set(value, [parseInt(code.slice(1, 3), 16), parseInt(code.slice(3, 5), 16), parseInt(code.slice(5, 7), 16), 255]);
    }
    const color = colors.get(value);
    pixels.data.set(showAtrium && atrium.cells[index] ? [Math.round((color[0] + 212) / 2), Math.round((color[1] + 155) / 2), Math.round((color[2] + 78) / 2), 255] : color, (y * w + x) * 4);
  }
  tileContext.putImageData(pixels, 0, 0); ctx.imageSmoothingEnabled = false; ctx.drawImage(tiles, left, top, pw, ph);
  tiles.width = tiles.height = 1;
  const xy = p => [left + (p.x / 4 + Math.floor(w / 2)) * scale, top + (h - 1 - (p.z / 4 + Math.floor(h / 2))) * scale];
  const overlap = (a, b) => !(a[2] + 5 < b[0] || a[0] > b[2] + 5 || a[3] + 5 < b[1] || a[1] > b[3] + 5);
  const font = size => { ctx.font = `${size}px "Map Sans", sans-serif`; };
  function text(value, x, y, size, color, centered = false, thick = false) {
    font(size); ctx.fillStyle = color; ctx.textAlign = centered ? 'center' : 'left'; ctx.textBaseline = centered ? 'middle' : 'top';
    if (thick) { ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeText(value, x, y); }
    ctx.fillText(value, x, y);
  }
  function line(x1, y1, x2, y2, color, width) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
  function polygon(points, color) { ctx.beginPath(); points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fillStyle = color; ctx.fill(); }
  function circle(x, y, radius, color) { ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke(); }
  function box([x1, y1, x2, y2], color, important) {
    ctx.fillStyle = important ? '#382c15' : bg; ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    ctx.strokeStyle = color; ctx.lineWidth = important ? 3 : 1; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  }
  const taken = [], jobs = [];
  const points = p => ['waterplant','cattail','event','treeguard','cavecamp'].includes(p.group) ? p.members : [p];
  const dots = markers.flatMap(points).map(p => { const [x, y] = xy(p); return [x - 10, y - 10, x + 10, y + 10]; });
  for (const p of markers) {
    const [px, py] = xy(p), important = ['chess', 'part'].includes(p.group) || activeToadstool(p) || !!p.atriumRole, size = important ? 27 : 20;
    const label = p.marker + ' ' + p.label, color = important ? '#ffe07c' : p.group === 'variant' ? '#f3a6cb' : p.group === 'wormhole' ? (p.color || '#8ec5ff') : p.group === 'treeguard' ? '#b0dc78' : p.group === 'waterplant' ? '#80c9ef' : p.group === 'cattail' ? '#f0c674' : p.group === 'event' ? eventColor(p) : p.group === 'npc' ? npcColor(p) : p.group === 'ruins' ? '#e5a967' : p.group === 'cavecamp' ? '#b8a9d6' : '#77dfcc';
    font(size); const bw = ctx.measureText(label).width + 20, bh = size + 16; let placement;
    outer: for (let radius = 28; radius < Math.hypot(pw, ph); radius += 18) for (const angle of [0, 22.5, -22.5, 45, -45, 67.5, -67.5, 90, -90, 112.5, -112.5, 135, -135, 157.5, -157.5, 180]) {
      const lx = px + radius * Math.cos(angle * Math.PI / 180), ly = py + radius * Math.sin(angle * Math.PI / 180);
      const bb = [lx - bw / 2, ly - bh / 2, lx + bw / 2, ly + bh / 2];
      if (bb[0] < left + 2 || bb[2] > left + pw - 2 || bb[1] < top + 2 || bb[3] > top + ph - 2) continue;
      if (taken.some(b => overlap(bb, b)) || dots.some(b => overlap(bb, b))) continue;
      placement = {lx, ly, bb}; break outer;
    }
    if (!placement) { canvas.width = canvas.height = 1; throw new Error('标签过密无法自动排布，请减少标记类型'); }
    taken.push(placement.bb); jobs.push({p, px, py, important, size, label, color, ...placement});
  }
  for (const j of jobs) { line(j.px, j.py, j.lx, j.ly, bg, 5); line(j.px, j.py, j.lx, j.ly, j.color, j.important ? 2 : 1); }
  for (const j of jobs) {
    const {p, px, py, lx, ly, bb, color, label, size, important} = j;
    box(bb, color, important); text(label, lx, ly - 1, size, color, true, important);
    if (p.group === 'chess') {
      circle(px, py, 21, color);
      polygon(Array.from({length: 10}, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = 17 * (i % 2 ? .45 : 1); return [px + Math.cos(a) * r, py + Math.sin(a) * r]; }), color);
    } else if (p.group === 'part') {
      circle(px, py, 15, color); polygon([[px, py - 10], [px + 10, py], [px, py + 10], [px - 10, py]], color);
    } else for (const point of points(p)) {
      const [x,y] = xy(point), radius = activeToadstool(p) || p.atriumRole ? 11 : 5;
      polygon([[x,y-radius],[x+radius,y],[x,y+radius],[x-radius,y]],color);
    }
  }
  text(`沙盒 ${model.mapid} · 重点地图 · 第 ${index} 张`, left, 28, 39, fg);
  text(showAtrium ? '暖金色地块：远古中庭 · 金色标记：大门与相关触手' : '棋盘与棋子优先高亮 · 固定规则自动生成 · 海洋按地形着色', left, 88, 24, muted);
  if (markers.length) text('重点位置', left, legendTop, 27, fg);
  markers.forEach((p, i) => {
    const color = ['chess', 'part'].includes(p.group) || p.atriumRole || activeToadstool(p) ? '#ffe07c' : p.group === 'variant' ? '#f3a6cb' : p.group === 'wormhole' ? (p.color || '#8ec5ff') : p.group === 'treeguard' ? '#b0dc78' : p.group === 'waterplant' ? '#80c9ef' : p.group === 'cattail' ? '#f0c674' : p.group === 'event' ? eventColor(p) : p.group === 'npc' ? npcColor(p) : p.group === 'ruins' ? '#e5a967' : p.group === 'cavecamp' ? '#b8a9d6' : '#77dfcc';
    text(p.marker + ' ' + p.label, left + (i % columns) * pw / columns, legendTop + 52 + Math.floor(i / columns) * 34, 20, color);
  });
  text('星形：棋盘/雕像；大菱形：可疑大理石。海草、香蒲、活动实体与树人按群标注、保留每个位置点；生物位置非实时。', left, height - 57, 22, muted);
  return {mapid: model.mapid, dimensions: [w, h], markers: markers.length, selected_records: model.entities.length, complete_visits: model.complete_visits, canvas};
}

export function canvasToPNG(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('浏览器无法导出图片')), 'image/png'));
}

export async function renderMap(model, profile, index, categories) {
  const {canvas, ...metadata} = drawMap(model, profile, index, categories);
  try { return {...metadata, png: await canvasToPNG(canvas)}; }
  finally { canvas.width = canvas.height = 1; }
}
