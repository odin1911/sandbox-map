import {renderMap, drawMap, canvasToPNG} from './render.mjs?v=20261217-wormholes';
const $ = selector => document.querySelector(selector);
let profile, activeWorker, abortCurrent, busy = false, redrawing = false, generation = 0, objectURLs = [];
function log(message) { $('#log').textContent += `${new Date().toLocaleTimeString()} ${message}\n`; }
function status(message) { $('#status').textContent = message; log(message); }
function buttons() {
  $('#analyze').disabled = $('#sample').disabled = busy || redrawing || !profile;
  const filters = $('#map-filters');
  if (filters) filters.disabled = busy || redrawing || !profile || filters.dataset.editable !== 'true';
  document.querySelectorAll('.history-item button').forEach(button => { button.disabled = busy || redrawing; });
  $('#analyze').textContent = busy ? '正在处理…' : profile ? '在本机生成地图' : '正在准备环境…';
  $('#cancel').hidden = !busy;
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sandbox-map-browser', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('history', {keyPath: 'id'});
      request.result.createObjectStore('results', {keyPath: 'id'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function updateHistory(record) {
  const db = await openDatabase();
  try { return await new Promise((resolve, reject) => {
    const tx = db.transaction(['history', 'results'], 'readwrite');
    let items;
    tx.oncomplete = () => resolve(items); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('历史更新被中断'));
    if (record) {
      tx.objectStore('results').put(record);
      tx.objectStore('history').put({id: record.id, created: record.created, filename: record.filename, mapids: record.maps.map(m => m.mapid)});
    }
    const request = tx.objectStore('history').getAll();
    request.onsuccess = () => {
      items = request.result.sort((a,b) => b.created - a.created || b.id.localeCompare(a.id));
      for (const item of items.splice(10)) {
        tx.objectStore('history').delete(item.id);
        tx.objectStore('results').delete(item.id);
      }
    };
  }); } finally { db.close(); }
}
async function readStore(store, key) {
  const db = await openDatabase();
  try { return await new Promise((resolve, reject) => {
    const request = key === undefined ? db.transaction(store).objectStore(store).getAll() : db.transaction(store).objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  }); } finally { db.close(); }
}
function element(tag, text, className) {
  const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node;
}
function download(blob, filename) {
  const url = URL.createObjectURL(blob), anchor = element('a'); anchor.href = url; anchor.download = filename;
  document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function showRecord(record) {
  for (const url of objectURLs) URL.revokeObjectURL(url); objectURLs = [];
  let shownMaps = record.maps, selected = ['chess', 'variant', 'poi', 'wormhole', 'entry'];
  const editable = record.maps.every(map => map.drawing);
  const section = $('#result');
  section.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 1; });
  section.replaceChildren(); section.hidden = false;
  section.append(element('h2', `已生成 ${record.maps.length} 张地图`));
  section.append(element('p', `${record.filename} · 本机处理 ${record.seconds.toFixed(2)} 秒`, 'muted'));
  const filters = element('fieldset', undefined, 'map-filters'); filters.id = 'map-filters'; filters.dataset.editable = String(editable);
  filters.append(element('legend', '显示内容'));
  const controls = [['chess','棋盘和棋子'],['variant','特殊生物'],['poi','地标'],['wormhole','虫洞'],['entry','入口']].map(([value, title]) => {
    const label = element('label'), input = element('input'); input.type = 'checkbox'; input.value = value; input.checked = true;
    label.append(input, document.createTextNode(title)); filters.append(label); return input;
  });
  const filterStatus = element('p', editable ? '切换后重新绘图；下载保存当前显示内容。' : '这条旧历史只有图片，无法切换分类。请重新选择原 PCAP 生成。', 'muted');
  filterStatus.setAttribute('role','status');
  section.append(filters, filterStatus);
  const views = record.maps.map((map, index) => {
    const card = element('article', undefined, 'card'); card.append(element('h2', `第 ${index+1} 张 · 沙盒 ${map.mapid}`));
    const count = element('p', `${map.dimensions.join(' × ')} · ${map.markers} 个标记`, 'muted'); card.append(count);
    const actions = element('div', undefined, 'actions'), zoom = element('button', '放大地图'), save = element('button', '保存 PNG', 'secondary');
    const viewer = element('div', undefined, 'viewer'); viewer.tabIndex = 0;
    const image = element('img'); image.alt = `第 ${index+1} 张沙盒 ${map.mapid} 的地图`; image.src = URL.createObjectURL(map.png); objectURLs.push(image.src); viewer.append(image);
    zoom.setAttribute('aria-pressed','false'); zoom.onclick = () => { const enabled = viewer.classList.toggle('zoom'); zoom.textContent = enabled ? '适应屏幕' : '放大地图'; zoom.setAttribute('aria-pressed',String(enabled)); };
    save.onclick = async () => {
      if (busy || redrawing) return;
      redrawing = true; buttons(); views.forEach(v => { v.save.disabled = true; });
      try {
        const current = shownMaps[index];
        download(current.png || await canvasToPNG(current.canvas), `地图-${index+1}-${map.mapid}.png`);
      } catch(error) { status('保存图片失败：'+error.message); }
      finally { redrawing = false; buttons(); views.forEach(v => { v.save.disabled = false; }); }
    };
    actions.append(zoom, save); card.append(actions, viewer); section.append(card);
    return {viewer, count, save};
  });
  filters.onchange = async () => {
    if (busy || redrawing || !profile || !editable) return;
    const next = controls.filter(input => input.checked).map(input => input.value);
    redrawing = true; buttons(); views.forEach(v => { v.save.disabled = true; });
    filterStatus.textContent = '正在更新地图…';
    const maps = [];
    try {
      for (const [index, map] of record.maps.entries()) {
        await new Promise(resolve => setTimeout(resolve,0));
        maps.push(drawMap(map.drawing,profile,index+1,next));
      }
      section.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 1; });
      views.forEach((v,i) => {
        maps[i].canvas.setAttribute('role','img');
        maps[i].canvas.setAttribute('aria-label',`第 ${i+1} 张沙盒 ${maps[i].mapid} 的地图`);
        v.viewer.replaceChildren(maps[i].canvas);
        v.count.textContent = `${maps[i].dimensions.join(' × ')} · ${maps[i].markers} 个标记`;
      });
      objectURLs.forEach(url => URL.revokeObjectURL(url)); objectURLs = [];
      shownMaps = maps; selected = next;
      filterStatus.textContent = next.length ? '显示已更新。下载保存当前显示内容；重新打开历史时默认全选。' : '已隐藏全部标记，仅显示地形。';
    } catch(error) {
      maps.forEach(map => { map.canvas.width = map.canvas.height = 1; });
      controls.forEach(input => { input.checked = selected.includes(input.value); });
      filterStatus.textContent = '更新失败，已保留原图：'+error.message;
    } finally {
      redrawing = false; buttons(); views.forEach(v => { v.save.disabled = false; });
    }
  };
  buttons();
}
async function refreshHistory() {
  const container = $('#history-list'); container.replaceChildren();
  try {
    const items = await updateHistory();
    if (!items.length) container.append(element('p','还没有历史记录。'));
    for (const item of items) {
      const row = element('div',undefined,'history-item');
      row.append(element('strong',new Date(item.created).toLocaleString()));
      row.append(element('p',`${item.filename} · ${item.mapids.length} 张 · ${item.mapids.join('、')}`));
      const button = element('button','打开结果','secondary');
      button.onclick = async () => { if (busy || redrawing) return; try { const record = await readStore('results',item.id); if (!record) throw new Error('记录已不存在'); showRecord(record); $('#result').scrollIntoView({behavior:'smooth'}); } catch(error) { status('读取历史失败：'+error.message); } };
      row.append(button); container.append(row);
    }
  } catch(error) { container.append(element('p','当前浏览器无法使用本机历史；仍可生成并下载地图。')); log('历史不可用：'+error.message); }
  buttons();
}
async function initialize() {
  $('#retry').hidden = true; status('正在准备轻量 JS 解析器和中文字体…');
  try {
    if (!window.Worker || !window.DecompressionStream || !window.BigInt) throw new Error('浏览器缺少后台线程、解压或大整数支持，请使用新版 Chrome/Edge。');
    const response = await fetch('profile.json?v=20261217-wormholes'); if (!response.ok) throw new Error('配置加载失败'); const loadedProfile = await response.json();
    const font = new FontFace('Map Sans','url(assets/map-font.otf?v=20261217-wormholes)'); await font.load(); document.fonts.add(font); profile = loadedProfile;
    status('准备完成。可先运行内置示例，再选择自己的 PCAP。');
  } catch(error) { profile = null; status('环境准备失败：'+error.message); $('#retry').hidden = false; }
  buttons();
}
async function run(file) {
  if (busy || redrawing || !profile) return;
  if (file.size > 32 * 1024 * 1024) { status('文件超过 32 MiB，请缩短抓包后重试。'); return; }
  busy = true; buttons(); const id = ++generation, started = performance.now();
  status(`正在本机读取 ${file.name}（${(file.size/1024/1024).toFixed(2)} MiB）…`);
  let timeout;
  try {
    const buffer = await file.arrayBuffer(); if (id !== generation) return;
    const parsed = await new Promise((resolve,reject) => {
      abortCurrent = () => reject(new Error('已取消处理'));
      const worker = activeWorker = new Worker('worker.js?v=20261217-wormholes',{type:'module'});
      timeout = setTimeout(() => { worker.terminate(); reject(new Error('解析超过 3 分钟，已停止；请缩短抓包后重试。')); },180000);
      worker.onerror = event => reject(new Error(event.message || '后台解析器启动失败'));
      worker.onmessage = ({data}) => {
        if (id !== generation) return;
        if (data.type === 'progress') status(data.message);
        if (data.type === 'error') reject(new Error(data.message));
        if (data.type === 'result') resolve(data.result);
      };
      worker.postMessage({buffer,profile},[buffer]);
    });
    clearTimeout(timeout); abortCurrent = null; activeWorker?.terminate(); activeWorker = null;
    const maps = [];
    for (const [index,map] of parsed.maps.entries()) {
      if (id !== generation) return;
      status(`正在本机绘制第 ${index+1}/${parsed.maps.length} 张地图…`);
      await new Promise(resolve => setTimeout(resolve,0));
      const {mapid,width,height,tiles,entities,complete_visits} = map;
      maps.push({...await renderMap(map,profile,index+1), drawing:{mapid,width,height,tiles,entities,complete_visits}});
    }
    if (id !== generation) return;
    const created = Date.now(), record = {id:created.toString(36)+'-'+Math.random().toString(36).slice(2,9),created,filename:file.name,maps,seconds:(performance.now()-started)/1000,diagnostics:parsed.diagnostics};
    showRecord(record);
    try { await updateHistory(record); status(`完成：${maps.length} 张地图，用时 ${record.seconds.toFixed(2)} 秒，已保存在当前浏览器。`); }
    catch(error) { status('地图已生成，但历史保存失败。请立即保存 PNG 留存。'); log(error.message); }
    log('诊断：'+JSON.stringify(parsed.diagnostics)); await refreshHistory();
    $('#result').scrollIntoView({behavior:'smooth'});
  } catch(error) { if (id === generation) status('处理失败：'+error.message); }
  finally { clearTimeout(timeout); if (id === generation) { abortCurrent=null;activeWorker?.terminate();activeWorker=null;busy=false;buttons(); } }
}
$('#capture-form').onsubmit = event => { event.preventDefault(); const file=$('#capture').files[0];if(file)run(file); };
$('#sample').onclick = async () => {
  if(busy || redrawing)return;
  try { const response=await fetch('assets/example.pcap?v=20261217-wormholes');if(!response.ok)throw new Error('示例文件加载失败');await run(new File([await response.blob()],'内置合成示例.pcap')); }
  catch(error) {status(error.message);}
};
$('#cancel').onclick = () => { generation++; abortCurrent?.();abortCurrent=null;activeWorker?.terminate();activeWorker=null;busy=false;buttons();status('已取消本次处理，可重新选择文件。'); };
$('#retry').onclick = initialize;
log('浏览器：'+navigator.userAgent);
initialize(); refreshHistory();
