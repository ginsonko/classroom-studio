'use strict';
const fs = require('fs/promises');
const path = require('path');
const TTL = 7 * 86400000;
/** 路径仅由已验证的录像目录生成；不接受外部路径，不保存请求配置或凭证。 */
async function analysisCache(folder, input = {}) {
  const file = path.join(folder, 'analysis-cache.json');
  if (input.action === 'clear') { await fs.rm(file, { force: true }); return null; }
  const signature = String(input.signature || '');
  if (!/^[a-f0-9]{64}$/.test(signature)) throw Error('录像分析缓存签名无效');
  let cache;
  try { cache = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
  if (!cache || cache.version !== 1 || cache.signature !== signature || !(Date.now() - cache.at >= 0 && Date.now() - cache.at < TTL) || !cache.batches || typeof cache.batches !== 'object' || Array.isArray(cache.batches)) cache = { version: 1, signature, at: Date.now(), batches: {} };
  // 文件局部损坏时只丢弃坏批，不让一个缓存条目阻止整节课继续分析。
  for (const [key, result] of Object.entries(cache.batches)) {
    if (!/^\d+:[1-9]\d*$/.test(key) || !result || !Array.isArray(result.frames) || !Array.isArray(result.weak) || typeof result.summary !== 'string') delete cache.batches[key];
  }
  if (input.action === 'write') {
    if (!/^\d+:\d+$/.test(input.key || '')) throw Error('录像分析批次编号无效');
    const result = input.result;
    if (!result || !Array.isArray(result.frames) || !Array.isArray(result.weak) || typeof result.summary !== 'string') throw Error('录像分析缓存格式无效');
    const entry = { frames: result.frames, weak: result.weak, summary: result.summary, model: typeof result.model === 'string' ? result.model.slice(0, 120) : '' };
    if (JSON.stringify(entry).length > 500000) throw Error('录像分析缓存过大');
    cache.batches[input.key] = entry;
    const tmp = file + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(cache));
    await fs.rename(tmp, file);
  }
  return cache;
}
module.exports = { analysisCache, TTL };
