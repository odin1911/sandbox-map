import {extractMaps} from './analyzer.mjs?v=20261218-category-help';
self.onmessage = async ({data}) => {
  try {
    if (!(data.buffer instanceof ArrayBuffer) || data.buffer.byteLength > 32 * 1024 * 1024)
      throw new Error('请选择不超过 32 MiB 的 PCAP 文件。');
    const result = await extractMaps(new Uint8Array(data.buffer), data.profile,
      message => self.postMessage({type: 'progress', message}));
    self.postMessage({type: 'result', result}, result.maps.map(map => map.tiles.buffer));
  } catch (error) { self.postMessage({type: 'error', message: error.message || String(error)}); }
};
