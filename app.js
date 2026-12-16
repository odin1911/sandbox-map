import {renderMap} from './render.mjs';
const $ = selector => document.querySelector(selector);
const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let profile, activeWorker, abortCurrent, busy = false, generation = 0, objectURLs = [];
function log(message) { $('#log').textContent += `${new Date().toLocaleTimeString()} ${message}\n`; }
function status(message) { $('#status').textContent = message; log(message); }
function buttons() {
  $('#analyze').disabled = $('#sample').disabled = busy || !profile;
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
async function saveRecord(record) {
  const db = await openDatabase();
  try { await new Promise((resolve, reject) => {
    const tx = db.transaction(['history', 'results'], 'readwrite');
    tx.objectStore('results').put(record);
    tx.objectStore('history').put({id: record.id, created: record.created, filename: record.filename, mapids: record.maps.map(m => m.mapid)});
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('保存被中断'));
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
function dataURL(blob) {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
}
async function exportHTML(record) {
  const images = await Promise.all(record.maps.map(map => dataURL(map.png)));
  const cards = record.maps.map((map, i) => `<section><h2>第 ${i+1} 张 · 沙盒 ${escapeHTML(map.mapid)}</h2><p>${map.markers} 个标记</p><button onclick="this.nextElementSibling.classList.toggle('zoom')">放大 / 适应屏幕</button><div class="viewer"><img alt="地图 ${i+1}" src="${images[i]}"></div></section>`).join('');
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>沙盒地图结果</title><style>body{background:#101d29;color:#e7eff3;font:16px system-ui;max-width:1100px;margin:auto;padding:16px}section{margin:24px 0}button{padding:12px;margin-bottom:12px}.viewer{overflow:auto;max-height:80vh}.viewer img{display:block;width:100%;max-width:none}.viewer.zoom img{width:2172px}</style><h1>${record.maps.length} 张沙盒地图</h1><p>${escapeHTML(record.filename)} · ${escapeHTML(new Date(record.created).toLocaleString())}</p>${cards}</html>`;
  download(new Blob([html], {type:'text/html;charset=utf-8'}), `地图结果-${record.id}.html`);
}
function showRecord(record) {
  for (const url of objectURLs) URL.revokeObjectURL(url); objectURLs = [];
  const section = $('#result'); section.replaceChildren(); section.hidden = false;
  section.append(element('h2', `已生成 ${record.maps.length} 张地图`));
  section.append(element('p', `${record.filename} · 本机处理 ${record.seconds.toFixed(2)} 秒`, 'muted'));
  const exportButton = element('button', '下载完整 HTML');
  exportButton.onclick = async () => { exportButton.disabled = true; try { await exportHTML(record); } catch (error) { status('导出失败：' + error.message); } finally { exportButton.disabled = false; } };
  section.append(exportButton);
  record.maps.forEach((map, index) => {
    const card = element('article', undefined, 'card'); card.append(element('h2', `第 ${index+1} 张 · 沙盒 ${map.mapid}`));
    card.append(element('p', `${map.dimensions.join(' × ')} · ${map.markers} 个标记`, 'muted'));
    const actions = element('div', undefined, 'actions'), zoom = element('button', '放大地图'), save = element('button', '保存 PNG', 'secondary');
    const viewer = element('div', undefined, 'viewer'); viewer.tabIndex = 0;
    const image = element('img'); image.alt = `第 ${index+1} 张沙盒 ${map.mapid} 的地图`; image.src = URL.createObjectURL(map.png); objectURLs.push(image.src); viewer.append(image);
    zoom.setAttribute('aria-pressed','false'); zoom.onclick = () => { const enabled = viewer.classList.toggle('zoom'); zoom.textContent = enabled ? '适应屏幕' : '放大地图'; zoom.setAttribute('aria-pressed',String(enabled)); };
    save.onclick = () => download(map.png, `地图-${index+1}-${map.mapid}.png`);
    actions.append(zoom, save); card.append(actions, viewer); section.append(card);
  });
}
async function refreshHistory() {
  const container = $('#history-list'); container.replaceChildren();
  try {
    const items = await readStore('history'); items.sort((a,b) => b.created - a.created);
    if (!items.length) container.append(element('p','还没有历史记录。'));
    for (const item of items) {
      const row = element('div',undefined,'history-item');
      row.append(element('strong',new Date(item.created).toLocaleString()));
      row.append(element('p',`${item.filename} · ${item.mapids.length} 张 · ${item.mapids.join('、')}`));
      const button = element('button','打开结果','secondary');
      button.onclick = async () => { try { const record = await readStore('results',item.id); if (!record) throw new Error('记录已不存在'); showRecord(record); $('#result').scrollIntoView({behavior:'smooth'}); } catch(error) { status('读取历史失败：'+error.message); } };
      row.append(button); container.append(row);
    }
  } catch(error) { container.append(element('p','当前浏览器无法使用本机历史；仍可生成并下载地图。')); log('历史不可用：'+error.message); }
}
async function initialize() {
  $('#retry').hidden = true; status('正在准备轻量 JS 解析器和中文字体…');
  try {
    if (!window.Worker || !window.DecompressionStream || !window.BigInt) throw new Error('浏览器缺少后台线程、解压或大整数支持，请使用新版 Chrome/Edge。');
    const response = await fetch('profile.json'); if (!response.ok) throw new Error('配置加载失败'); profile = await response.json();
    const font = new FontFace('Map Sans','url(assets/map-font.otf)'); await font.load(); document.fonts.add(font);
    status('准备完成。可先运行内置示例，再选择自己的 PCAP。');
  } catch(error) { profile = null; status('环境准备失败：'+error.message); $('#retry').hidden = false; }
  buttons();
}
async function run(file) {
  if (busy || !profile) return;
  if (file.size > 32 * 1024 * 1024) { status('文件超过 32 MiB，请缩短抓包后重试。'); return; }
  busy = true; buttons(); const id = ++generation, started = performance.now();
  status(`正在本机读取 ${file.name}（${(file.size/1024/1024).toFixed(2)} MiB）…`);
  let timeout;
  try {
    const buffer = await file.arrayBuffer(); if (id !== generation) return;
    const parsed = await new Promise((resolve,reject) => {
      abortCurrent = () => reject(new Error('已取消处理'));
      const worker = activeWorker = new Worker('worker.js',{type:'module'});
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
      maps.push(await renderMap(map,profile,index+1));
    }
    if (id !== generation) return;
    const created = Date.now(), record = {id:created.toString(36)+'-'+Math.random().toString(36).slice(2,9),created,filename:file.name,maps,seconds:(performance.now()-started)/1000,diagnostics:parsed.diagnostics};
    showRecord(record);
    try { await saveRecord(record); status(`完成：${maps.length} 张地图，用时 ${record.seconds.toFixed(2)} 秒，已保存在当前浏览器。`); }
    catch(error) { status('地图已生成，但历史保存失败。请立即下载 HTML 留存。'); log(error.message); }
    log('诊断：'+JSON.stringify(parsed.diagnostics)); await refreshHistory();
    $('#result').scrollIntoView({behavior:'smooth'});
  } catch(error) { if (id === generation) status('处理失败：'+error.message); }
  finally { clearTimeout(timeout); if (id === generation) { abortCurrent=null;activeWorker?.terminate();activeWorker=null;busy=false;buttons(); } }
}
$('#capture-form').onsubmit = event => { event.preventDefault(); const file=$('#capture').files[0];if(file)run(file); };
$('#sample').onclick = async () => {
  if(busy)return;
  try { const response=await fetch('assets/example.pcap');if(!response.ok)throw new Error('示例文件加载失败');await run(new File([await response.blob()],'内置合成示例.pcap')); }
  catch(error) {status(error.message);}
};
$('#cancel').onclick = () => { generation++; abortCurrent?.();abortCurrent=null;activeWorker?.terminate();activeWorker=null;busy=false;buttons();status('已取消本次处理，可重新选择文件。'); };
$('#retry').onclick = initialize;
log('浏览器：'+navigator.userAgent);
initialize(); refreshHistory();
