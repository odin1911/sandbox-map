import {renderMap, worldType} from './render.mjs?v=20261231-oasis-spider';

export const DATA_VERSION = 11;
export const DRAWING_VERSION = 14;

export function sourceLabel(source) {
  return source === 'sample' ? '内置示例' : source === 'capture' ? '我的抓包' : '来源未记录（旧历史）';
}

export function parseWarnings(diagnostics = {}) {
  const messages = [];
  if (diagnostics['沙盒缺少完整实体响应'] > 0)
    messages.push(`有 ${diagnostics['沙盒缺少完整实体响应']} 次沙盒进房未收到完整实体，可能有地图未生成。`);
  if (diagnostics['进房响应未包含tiles'] > 0)
    messages.push(`有 ${diagnostics['进房响应未包含tiles']} 次进房响应未含地形，可能是过渡场景或数据不完整。`);
  if (diagnostics['地图会话缺握手或协议校验失败'] > 0)
    messages.push(`有 ${diagnostics['地图会话缺握手或协议校验失败']} 条候选地图会话无法解析，地图可能未全部提取。`);
  return messages.join(' ');
}

export async function renderRecordMap(model, profile, index, categories) {
  const {mapid,width,height,tiles,entities,complete_visits} = model;
  const drawing = {mapid,width,height,tiles,entities,complete_visits,worldType:worldType(model)};
  try { return {...await renderMap(model,profile,index,categories), drawing}; }
  catch (error) {
    return {mapid,dimensions:[width,height],drawing,render_error:error.message || String(error)};
  }
}
