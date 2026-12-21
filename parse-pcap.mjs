#!/usr/bin/env node

// 直接把本地 PCAP 解析成 JSON，不需要浏览器或模型。
import {readFile, writeFile} from 'node:fs/promises';
import {basename, dirname, extname, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {extractMaps} from './analyzer.mjs';
import {worldType} from './render.mjs';

function usage(message) {
  if (message) console.error(`错误：${message}\n`);
  console.error('用法：node parse-pcap.mjs <input.pcap> [output.json]');
  console.error('示例：node parse-pcap.mjs ./session.pcap ./session.json');
  process.exitCode = 2;
}

const [, , inputArg, outputArg] = process.argv;
if (inputArg === '--help' || inputArg === '-h') { usage(); process.exit(2); }
if (!inputArg) { usage(); process.exit(2); }

const input = resolve(inputArg);
const output = resolve(outputArg || `${dirname(input)}/${basename(input, extname(input))}.json`);

try {
  const profile = JSON.parse(await readFile(new URL('./profile.json', import.meta.url), 'utf8'));
  const bytes = await readFile(input);
  const started = performance.now();
  const parsed = await extractMaps(bytes, profile, message => process.stderr.write(`${message}\n`));
  const json = {
    format: 'sandbox-map-pcap-json',
    format_version: 1,
    source_file: basename(input),
    generated_at: new Date().toISOString(),
    parse_seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
    map_count: parsed.maps.length,
    diagnostics: parsed.diagnostics,
    maps: parsed.maps.map(map => ({
      mapid: map.mapid,
      world_type: worldType(map),
      dimensions: [map.width, map.height],
      complete_visits: map.complete_visits || 0,
      terrain: Array.from(map.tiles),
      entities: map.entities.map(({id, target, prefab, label, group, x, z}) =>
        Object.fromEntries(Object.entries({id, target, prefab, label, group, x, z}).filter(([, value]) => value !== undefined))
      )
    }))
  };
  await writeFile(output, JSON.stringify(json));
  console.log(`已生成 ${output}`);
  console.log(`地图 ${json.map_count} 张，实体 ${json.maps.reduce((sum, map) => sum + map.entities.length, 0)} 条`);
} catch (error) {
  usage(error.message || String(error));
}
