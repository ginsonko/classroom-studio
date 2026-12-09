/** 分批执行的纯逻辑：成功子批立即持久化；原始帧下标始终不变，避免错配题图。 */
export async function analyzeBatches<T>(o: {
  count: number; batch: number; cached: Record<string, T>;
  run: (from: number, size: number) => Promise<T>;
  save: (key: string, result: T) => Promise<void>;
}) {
  const replies: T[] = [], skipped: { from: number; count: number; reason: string }[] = [];
  let succeeded = 0;
  async function visit(from: number, size: number): Promise<void> {
    const key = `${from}:${size}`;
    if (o.cached[key]) { replies.push(o.cached[key]); succeeded += size; return; }
    // 上次大批失败但子批成功：直接沿原拆分树恢复，不重复提交大批。
    const child = Object.keys(o.cached).some((k) => { const [f, n] = k.split(':').map(Number); return f >= from && f + n <= from + size && n < size; });
    let result: T;
    try {
      if (child && size > 1) throw Error('恢复子批');
      result = await o.run(from, size);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      // 余额、鉴权和模型不支持等确定性错误拆图无益，不增加费用。
      if (/余额|额度不足|API Key|权限|没有可用|不支持|不接受|401|403|429/.test(reason)) throw e;
      if (size > 1) { const half = Math.floor(size / 2); await visit(from, half); await visit(from + half, size - half); }
      else skipped.push({ from, count: size, reason: reason.slice(0, 200) });
      return;
    }
    // 缓存落盘失败绝不再请求模型。
    await o.save(key, result);
    o.cached[key] = result; replies.push(result); succeeded += size;
  }
  for (let i = 0; i < o.count; i += o.batch) await visit(i, Math.min(o.batch, o.count - i));
  if (!succeeded || succeeded < o.count / 2) throw Error(`只完成 ${succeeded}/${o.count} 张画面，已保存进度，可重新分析继续。${skipped[0]?.reason || ''}`);
  return { replies, skipped, succeeded };
}

export function analysisModels(opts: { visionModel?: string; textModel?: string }, settings: { analysisVisionModel?: string; analysisTextModel?: string }, cfg: { model?: string; visionModel?: string }) {
  return { visionModel: opts.visionModel || settings.analysisVisionModel || cfg.visionModel || cfg.model || '', textModel: opts.textModel || settings.analysisTextModel || cfg.model || '' };
}

/** 批次只携带前后两分钟的时间线；完整时间线仍用于最后精析。 */
export function batchChapters<T extends { t: number }>(chapters: T[], times: number[]) {
  return times.length ? chapters.filter((c) => c.t >= Math.min(...times) - 120 && c.t <= Math.max(...times) + 120) : [];
}

export async function analysisSignature(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function imageSize(width: number, height: number) {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
export async function compressAnalysisImage(url: string): Promise<string> {
  const img = new Image(); img.src = url; await img.decode();
  const size = imageSize(img.naturalWidth, img.naturalHeight), canvas = document.createElement('canvas');
  canvas.width = size.width; canvas.height = size.height;
  try {
    const g = canvas.getContext('2d'); if (!g) throw Error('无法准备分析图片');
    g.fillStyle = '#fff'; g.fillRect(0, 0, size.width, size.height);
    g.drawImage(img, 0, 0, size.width, size.height);
    return canvas.toDataURL('image/jpeg', 0.84);
  } finally { canvas.width = 0; canvas.height = 0; }
}
