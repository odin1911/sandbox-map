import {worldType, categoriesForWorld, namesForWorld} from './map-categories.mjs?v=20261231-oasis-spider';
import {drawMap, canvasToPNG} from './render.mjs?v=20261231-oasis-spider';
import {DATA_VERSION, DRAWING_VERSION, sourceLabel, parseWarnings, renderRecordMap} from './results.mjs?v=20261231-oasis-spider';
const $ = selector => document.querySelector(selector);
let profile, activeWorker, abortCurrent, busy = false, redrawing = false, generation = 0, objectURLs = [];
function log(message) { $('#log').textContent += `${new Date().toLocaleTimeString()} ${message}\n`; }
function status(message) { $('#status').textContent = message; log(message); }
function buttons() {
  $('#analyze').disabled = $('#sample').disabled = $('#sample-cave').disabled = busy || redrawing || !profile;
  document.querySelectorAll('.map-filters').forEach(filters => { filters.disabled = busy || redrawing || !profile || filters.dataset.editable !== 'true'; });
  document.querySelectorAll('.map-retry').forEach(button => { button.disabled = busy || redrawing || !profile; });
  document.querySelectorAll('.map-save').forEach(button => { button.disabled = busy || redrawing || button.dataset.ready !== 'true'; });
  document.querySelectorAll('.history-item button').forEach(button => { button.disabled = busy || redrawing; });
  $('#analyze').textContent = busy ? '正在处理…' : profile ? '在本机生成地图' : '正在准备环境…';
  $('#cancel').hidden = !busy;
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sandbox-map-browser', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('history')) db.createObjectStore('history', {keyPath: 'id'});
      if (!db.objectStoreNames.contains('results')) db.createObjectStore('results', {keyPath: 'id'});
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', {keyPath: 'key'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function loadCategoryPrefs() {
  const prefs = {surface: categoriesForWorld('surface'), cave: categoriesForWorld('cave')};
  try {
    const [surfaceRec, caveRec] = await Promise.all([readStore('settings', 'filters:surface'), readStore('settings', 'filters:cave')]);
    for (const [type, rec] of [['surface', surfaceRec], ['cave', caveRec]]) {
      const valid = new Set(categoriesForWorld(type));
      if (Array.isArray(rec?.value)) prefs[type] = rec.value.filter(v => valid.has(v));
    }
  } catch (error) { log('分类偏好读取失败，使用默认全选：'+error.message); }
  return prefs;
}
async function saveCategoryPrefs(type, values) {
  const valid = new Set(categoriesForWorld(type));
  const filtered = values.filter(v => valid.has(v));
  try {
    const db = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('settings', 'readwrite');
        tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
        tx.objectStore('settings').put({key: `filters:${type}`, value: filtered, updated: Date.now()});
      });
    } finally { db.close(); }
    return true;
  } catch (error) { log('分类偏好保存失败：'+error.message); return false; }
}
async function updateHistory(record) {
  const db = await openDatabase();
  try { return await new Promise((resolve, reject) => {
    const tx = db.transaction(['history', 'results'], 'readwrite');
    let items;
    tx.oncomplete = () => resolve(items); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('历史更新被中断'));
    if (record) {
      tx.objectStore('results').put(record);
      tx.objectStore('history').put({id: record.id, created: record.created, filename: record.filename, mapids: record.maps.map(m => m.mapid), source:record.source, dataVersion:record.dataVersion, drawingVersion:record.drawingVersion});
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
const categories = [['chess','棋盘和棋子'],['variant','特殊生物'],['poi','地标'],['resource','资源点'],['boss','boss点位'],['wormhole','虫洞'],['entry','入口'],['treeguard','树人守卫'],['waterplant','海草刷新点'],['cattail','香蒲'],['event','活动实体'],['npc','绿洲之诗 NPC'],['turret','眼球炮塔'],['panflute','排箫'],['ruins','远古遗迹'],['cavecamp','地下聚落']];
function categoryControls(title, selected, editable = true, items = categories) {
  const fieldset = element('fieldset', undefined, 'map-filters'); fieldset.dataset.editable = String(editable);
  fieldset.append(element('legend',title));
  const controls = items.map(([value,title]) => {
    const label = element('label'), input = element('input'); input.type = 'checkbox'; input.value = value; input.checked = selected.includes(value);
    label.append(input, document.createTextNode(title)); fieldset.append(label); return input;
  });
  return {fieldset,controls};
}
async function showRecord(record, fromHistory = false) {
  for (const url of objectURLs) URL.revokeObjectURL(url); objectURLs = [];
  const editable = record.maps.every(map => map.drawing);
  const mapTypes = record.maps.map(map => worldType(map.drawing || map));
  const activeTypes = [...new Set(mapTypes)];
  const allowedSet = new Set(activeTypes.flatMap(t => categoriesForWorld(t)));
  const activeCategories = categories.filter(([value]) => allowedSet.has(value));
  const prefs = await loadCategoryPrefs();
  const section = $('#result');
  section.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 1; });
  section.replaceChildren(); section.hidden = false;
  const heading = element('h2'); section.append(heading);
  section.append(element('p', `${fromHistory ? '历史记录' : '本次分析'} · ${sourceLabel(record.source)} · 生成时间：${new Date(record.created).toLocaleString()}`, 'result-meta'));
  section.append(element('p', `${record.filename} · 本机处理 ${record.seconds.toFixed(2)} 秒 · 数据版本：${record.dataVersion ?? '旧版未记录'} · 绘图版本：${record.drawingVersion ?? '旧版未记录'}`, 'muted'));
  const warning = parseWarnings(record.diagnostics);
  if (warning) { const notice = element('p','数据完整性提示：'+warning,'notice'); notice.setAttribute('role','status'); section.append(notice); }
  if (fromHistory && record.drawingVersion !== DRAWING_VERSION && editable)
    section.append(element('p','这条历史将按当前显示规则重绘；原有记录和生成时间保留。','muted'));
  if (fromHistory && (record.dataVersion ?? 1) < 2) section.append(element('p','旧历史未保存树人守卫和海草；请重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 3) section.append(element('p','已有的眼骨、舞台之手、格罗姆雕像、海象营地和复活石已归入资源点；曼德拉草和活木树需重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 4) section.append(element('p','巨型花和蜂后蜂巢已归入 boss点位；新增 Boss 刷新点和麋鹿鹅巢区需重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 5) section.append(element('p','旧历史未保存眼球炮塔；请重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 6) section.append(element('p','旧历史未保存排箫；请重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 7) section.append(element('p','旧历史未保存洞穴新增实体（远古遗迹、地下聚落等）；请重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 8) section.append(element('p','旧历史中的海草是单株数据；海草刷新点、巨鸟祭坛和饼干切割机刷新点需重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 9 && mapTypes.includes('cave')) section.append(element('p','旧地下历史未保存蟾蜍帽的状态，无法判断出现点；请重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 10 && mapTypes.includes('surface')) section.append(element('p','旧地上历史未保存香蒲；请重新选择原 PCAP 生成。','muted'));
  if (fromHistory && editable && (record.dataVersion ?? 1) < 11 && mapTypes.includes('surface')) section.append(element('p','旧地上历史未保存活动实体（猴面包树、芦荟、龙舌兰、岩浆虫）；请重新选择原 PCAP 生成。','muted'));
  const filterSets = activeTypes.map(type => ({type,...categoryControls(`${type === 'cave' ? '地下' : '地上'}地图显示内容`,prefs[type],editable,categories.filter(([value]) => categoriesForWorld(type).includes(value)))}));
  for (const {type,fieldset} of filterSets) { fieldset.id = `map-filters-${type}`; section.append(fieldset); }
  const filterStatus = element('p', editable ? '切换仅重绘地图并保存勾选偏好；保存 PNG 对应当前显示内容。' : '这条旧历史只有图片，无法切换分类。请重新选择原 PCAP 生成。', 'muted');
  filterStatus.setAttribute('role','status'); section.append(filterStatus);
  const help = element('details',undefined,'category-help'), definitions = element('dl');
  help.append(element('summary',`分类内容说明（${activeCategories.length} 类）`));
  help.append(element('p','以下是当前支持识别的内容，不代表每张地图都有。位置以抓包时为准；旧历史缺少的实体需重新解析原 PCAP。','muted'));
  const notes = {
    chess:'附近雕像合并为棋盘标记，散落部件单独显示。',
    resource:'活木树也称完全正常的树。',
    poi:'绿洲湖与 boss点位中的蚁狮刷新点分别标记。',
    boss:'刷新点和巢区不代表 Boss 当时已出现；地下远古中庭由远古大门和地形识别。',
    wormhole:'确认配对后，两端使用相同颜色和组字母并互指；没有链接信息时只标位置，不猜测配对。地下中庭大触手两端会特别标记。',
    treeguard:'邻近个体共用带数量的标签，各个位置点仍保留。',
    waterplant:'指海中的 waterplant_spawner_rough 刷新点，不包括单株海草或普通海带；邻近点位共用数量标签，各个位置点仍保留。',
    cattail:'指实体名为 cattail_plant 的香蒲；同一处相邻个体合并为带数量标签，各个位置点仍保留。',
    event:'活动实体包括猴面包树、芦荟、龙舌兰和岩浆虫；同类相邻个体合并为带数量标签，各个位置点仍保留。',
    npc:'仅分析绿洲之诗数据：紫色为实体 NPC，黄色为固定交互点，绿色为建筑或蜘蛛巢聚集区。',
    panflute:'逐支标记，不表示现在仍未被拾取。',
    ruins:'含远古箱子、远古雕像与发条生物；嫌标记较密时可单独取消勾选。',
    cavecamp:'兔人房与穴居猴桶各自按邻近位置合并标签，各个位置点仍保留。'
  };
  for (const type of activeTypes) {
    definitions.append(element('dt',type === 'cave' ? '地下地图' : '地上地图'));
    for (const [group,title] of categories.filter(([value]) => categoriesForWorld(type).includes(value))) {
      const names = namesForWorld(profile,group,type);
      const note = type === 'cave' && ['poi','resource'].includes(group) ? '' : notes[group] || '';
      definitions.append(element('dt',title),element('dd',names.join('、')+'。'+note));
    }
  }
  help.append(definitions); section.append(help);
  const views = record.maps.map((map,index) => {
    const card = element('article',undefined,'card'); card.append(element('h2',`第 ${index+1} 张 · ${mapTypes[index] === 'cave' ? '地下' : '地上'}沙盒 ${map.mapid}`));
    const count = element('p',undefined,'muted'), error = element('p',undefined,'notice'); error.setAttribute('role','status');
    const mapAllowed = new Set(categoriesForWorld(mapTypes[index]));
    const local = categoryControls('调整这张图的显示内容',prefs[mapTypes[index]],!!map.drawing,categories.filter(([value]) => mapAllowed.has(value)));
    const retry = element('button',`重试第 ${index+1} 张`,'secondary map-retry'); retry.type = 'button';
    const recovery = element('div'); recovery.append(local.fieldset,retry);
    const actions = element('div',undefined,'actions'), zoom = element('button','放大地图'), save = element('button','保存 PNG','secondary map-save');
    const viewer = element('div',undefined,'viewer'); viewer.tabIndex = 0;
    zoom.setAttribute('aria-pressed','false'); zoom.onclick = () => { const enabled = viewer.classList.toggle('zoom'); zoom.textContent = enabled ? '适应屏幕' : '放大地图'; zoom.setAttribute('aria-pressed',String(enabled)); };
    save.onclick = async () => {
      if (busy || redrawing) return;
      redrawing = true; buttons();
      try { const current = views[index].current; download(current.png || await canvasToPNG(current.canvas),`地图-${index+1}-${map.mapid}.png`); }
      catch(error) { status('保存图片失败：'+error.message); }
      finally { redrawing = false; buttons(); }
    };
    retry.onclick = () => repaint([index],local.controls.filter(input => input.checked).map(input => input.value));
    actions.append(zoom,save); card.append(count,error,recovery,actions,viewer); section.append(card);
    return {viewer,count,error,recovery,local,retry,zoom,save,current:map,url:null,errorMessage:map.render_error || ''};
  });
  function summary() {
    const ready = views.filter(v => v.current.png || v.current.canvas).length, failed = views.filter(v => v.errorMessage).length;
    heading.textContent = `地图结果 · ${ready}/${views.length} 张可查看${failed ? ` · ${failed} 张需重试` : ''}`;
  }
  function updateView(index, next) {
    const v = views[index], map = record.maps[index];
    if (next) {
      if (v.current.canvas && v.current.canvas !== next.canvas) v.current.canvas.width = v.current.canvas.height = 1;
      if (v.url) { URL.revokeObjectURL(v.url); objectURLs = objectURLs.filter(url => url !== v.url); v.url = null; }
      v.current = next;
      const image = next.canvas || (next.png ? element('img') : null);
      if (image) {
        const title = `第 ${index+1} 张沙盒 ${map.mapid} 的地图`;
        if (next.canvas) { image.setAttribute('role','img'); image.setAttribute('aria-label',title); }
        else { image.alt = title; image.src = v.url = URL.createObjectURL(next.png); objectURLs.push(v.url); }
        v.viewer.replaceChildren(image);
      } else v.viewer.replaceChildren();
    }
    const available = !!(v.current.png || v.current.canvas);
    v.count.textContent = `${map.dimensions.join(' × ')} · ${available ? `${v.current.markers} 个标记` : '尚未出图'}`;
    v.viewer.hidden = !available; v.zoom.disabled = !available; v.save.dataset.ready = String(available);
    v.error.hidden = !v.errorMessage;
    v.error.textContent = v.errorMessage ? `${available ? '更新失败，保留上一次显示：' : '绘图失败：'}${v.errorMessage}` : '';
    v.recovery.hidden = !v.errorMessage || !map.drawing;
    summary(); buttons();
  }
  async function repaint(indices,next) {
    if (!profile || !editable || redrawing) return;
    redrawing = true; buttons(); filterStatus.textContent = '正在更新地图…';
    let failed = 0;
    try {
      for (const index of indices) {
        await new Promise(resolve => setTimeout(resolve,0));
        const v = views[index]; v.local.controls.forEach(input => { input.checked = next.includes(input.value); });
        try { const result = drawMap(record.maps[index].drawing,profile,index+1,next); v.errorMessage = ''; updateView(index,result); }
        catch(error) { failed++; v.errorMessage = error.message || String(error); updateView(index); }
      }
      filterStatus.textContent = failed ? `已更新 ${indices.length-failed} 张，${failed} 张未更新。请在失败地图下减选分类并重试，其他结果已保留。` : '显示已更新。单图重试只影响该图；对应地上或地下开关会覆盖该类地图的单图选择。';
    } finally { redrawing = false; buttons(); }
  }
  views.forEach((v,i) => updateView(i,v.current));
  for (const {type,fieldset,controls} of filterSets) fieldset.onchange = async () => {
    if (busy || redrawing) return;
    const next = controls.filter(input => input.checked).map(input => input.value);
    prefs[type] = next;
    const saved = saveCategoryPrefs(type,next);
    await repaint(views.map((_,i) => i).filter(i => mapTypes[i] === type),next);
    if (!await saved) filterStatus.textContent += ' 分类偏好保存失败，刷新后可能无法保留。';
  };
  if (fromHistory && editable && profile) {
    for (const type of activeTypes) await repaint(views.map((_,i) => i).filter(i => mapTypes[i] === type),prefs[type]);
  }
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
      row.append(element('p',`${sourceLabel(item.source)} · ${item.filename} · ${item.mapids.length} 张 · ${item.mapids.join('、')}`));
      const button = element('button','打开结果','secondary');
      button.onclick = async () => { if (busy || redrawing) return; redrawing = true; buttons(); try { const record = await readStore('results',item.id); if (!record) throw new Error('记录已不存在'); redrawing = false; await showRecord(record,true); $('#result').scrollIntoView({behavior:'smooth'}); } catch(error) { status('读取历史失败：'+error.message); } finally { redrawing = false; buttons(); } };
      row.append(button); container.append(row);
    }
  } catch(error) { container.append(element('p','当前浏览器无法使用本机历史；仍可生成并下载地图。')); log('历史不可用：'+error.message); }
  buttons();
}
export async function initialize() {
  status('正在加载地图配置和中文字体…');
  const controller = new AbortController(); let timeout;
  try {
    if (!window.Worker || !window.DecompressionStream || !window.BigInt) throw new Error('浏览器缺少后台线程、解压或大整数支持，请使用新版 Chrome/Edge。');
    const font = new FontFace('Map Sans','url(assets/map-font.otf?v=20261231-activity)');
    const [loadedProfile] = await Promise.race([
      Promise.all([fetch('profile.json?v=20261231-oasis-spider',{signal:controller.signal}).then(response => { if (!response.ok) throw new Error('配置加载失败'); return response.json(); }),font.load()]),
      new Promise((_,reject) => { timeout = setTimeout(() => { controller.abort(); reject(new Error('配置或字体加载超时，请检查网络后重试。')); },15000); })
    ]);
    document.fonts.add(font); profile = loadedProfile;
    status('准备完成。可先运行内置示例，再选择自己的 PCAP。');
    refreshHistory();
  } catch(error) { profile = null; throw error; }
  finally { clearTimeout(timeout); controller.abort(); buttons(); }
}
async function run(file, source = 'capture') {
  if (busy || redrawing || !profile) return;
  if (file.size > 32 * 1024 * 1024) { status('文件超过 32 MiB，请缩短抓包后重试。'); return; }
  busy = true; buttons(); const id = ++generation, started = performance.now();
  status(`正在本机读取 ${file.name}（${(file.size/1024/1024).toFixed(2)} MiB）…`);
  let timeout;
  try {
    const buffer = await file.arrayBuffer(); if (id !== generation) return;
    const parsed = await new Promise((resolve,reject) => {
      abortCurrent = () => reject(new Error('已取消处理'));
      const worker = activeWorker = new Worker('worker.js?v=20261231-oasis-spider',{type:'module'});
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
    const prefs = await loadCategoryPrefs();
    const maps = [];
    for (const [index,map] of parsed.maps.entries()) {
      if (id !== generation) return;
      status(`正在本机绘制第 ${index+1}/${parsed.maps.length} 张地图…`);
      await new Promise(resolve => setTimeout(resolve,0));
      maps.push(await renderRecordMap(map,profile,index+1,prefs[worldType(map)]));
    }
    if (id !== generation) return;
    const created = Date.now(), record = {id:created.toString(36)+'-'+Math.random().toString(36).slice(2,9),created,filename:file.name,source,dataVersion:DATA_VERSION,drawingVersion:DRAWING_VERSION,maps,seconds:(performance.now()-started)/1000,diagnostics:parsed.diagnostics};
    await showRecord(record);
    const ready = maps.filter(map => map.png).length;
    const completion = `解析到 ${maps.length} 张地图，${ready} 张已出图${ready < maps.length ? `，${maps.length-ready} 张绘图失败，可减选分类重试` : ''}。`;
    try { await updateHistory(record); status(completion + '已保存到本机历史。' + parseWarnings(parsed.diagnostics)); }
    catch(error) { status(completion + '历史保存失败，请保存可用的 PNG 留存。' + parseWarnings(parsed.diagnostics)); log(error.message); }
    log('诊断：'+JSON.stringify(parsed.diagnostics)); await refreshHistory();
    $('#result').scrollIntoView({behavior:'smooth'});
  } catch(error) { if (id === generation) status('处理失败：'+error.message); }
  finally { clearTimeout(timeout); if (id === generation) { abortCurrent=null;activeWorker?.terminate();activeWorker=null;busy=false;buttons(); } }
}
$('#capture-form').onsubmit = event => { event.preventDefault(); const file=$('#capture').files[0];if(file)run(file); };
async function runSample(path, filename) {
  if (busy || redrawing) return;
  try {
    const response = await fetch(path);
    if (!response.ok) throw new Error('示例文件加载失败');
    await run(new File([await response.blob()], filename), 'sample');
  } catch (error) { status(error.message); }
}
$('#sample').onclick = () => runSample('assets/example.pcap?v=20261221-filters', '内置合成示例-地上.pcap');
$('#sample-cave').onclick = () => runSample('assets/example-cave.pcap?v=20261221-filters', '内置合成示例-地下.pcap');
$('#cancel').onclick = () => { generation++; abortCurrent?.();abortCurrent=null;activeWorker?.terminate();activeWorker=null;busy=false;buttons();status('已取消本次处理，可重新选择文件。'); };
log('浏览器：'+navigator.userAgent);
