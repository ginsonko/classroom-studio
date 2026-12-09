'use strict';
// 本地 HTTP 故障注入 + 真实磁盘缓存 + 生产逻辑回归；不连接真实 AI、不读取用户数据。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { compile } = require('./run-ts.cjs');
const { analysisCache, TTL } = require('../electron/analysis-cache.cjs');
const { analysisSettings } = require('../electron/analysis-settings.cjs');
const ai = require('../electron/ai.cjs')._test;
const root = path.resolve(__dirname, '..'), out = path.join(root, '.out', 'v190-unit');
fs.mkdirSync(out, { recursive: true });
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('PASS ' + name); };
async function load(name) { return require(await compile(path.join(root, 'src', name + '.ts'), path.join(out, name.replaceAll('/', '-') + '.cjs'))); }
const reply = (s = '已识别') => ({ frames: [], weak: [], summary: s, model: 'vision' });
(async () => {
  const batch = await load('lib/analysisBatch'), refresh = await load('lib/analysisRefresh');
  const auto = await load('lib/autopilotLogic'), schedule = await load('doc/scheduleModel');
  const deliver = await load('lib/deliverBundles'), evidence = await load('lib/lessonEvidence');
  const folder = fs.mkdtempSync(path.join(out, 'cache-')), signature = 'a'.repeat(64);
  await test('成功批立即落盘、拆半 4→2→1、下次只请求失败帧', async () => {
    const calls = [];
    const cached = (await analysisCache(folder, { action: 'read', signature })).batches;
    const run = async (from, size) => { calls.push(`${from}:${size}`); if (size > 1 || from === 3) throw Error('JSON 解析失败'); return reply(String(from)); };
    const save = (key, result) => analysisCache(folder, { action: 'write', signature, key, result });
    const r = await batch.analyzeBatches({ count: 4, batch: 4, cached, run, save });
    assert.equal(r.succeeded, 3); assert.equal(r.skipped.length, 1);
    assert.deepEqual(calls, ['0:4', '0:2', '0:1', '1:1', '2:2', '2:1', '3:1']);
    calls.length = 0;
    const next = await batch.analyzeBatches({ count: 4, batch: 4, cached: (await analysisCache(folder, { action: 'read', signature })).batches, run: async (f, n) => { calls.push(`${f}:${n}`); return reply(); }, save });
    assert.equal(next.succeeded, 4); assert.deepEqual(calls, ['3:1']);
    const hit = await batch.analyzeBatches({ count: 4, batch: 4, cached: (await analysisCache(folder, { action: 'read', signature })).batches, run: async () => { throw Error('不应重复付费'); }, save });
    assert.equal(hit.succeeded, 4);
  });
  await test('输入签名变更、7 天过期、fresh 清理均不复用旧缓存', async () => {
    assert.deepEqual((await analysisCache(folder, { action: 'read', signature: 'b'.repeat(64) })).batches, {});
    const file = path.join(folder, 'analysis-cache.json'), c = JSON.parse(fs.readFileSync(file)); c.at = Date.now() - TTL - 1; fs.writeFileSync(file, JSON.stringify(c));
    assert.deepEqual((await analysisCache(folder, { action: 'read', signature })).batches, {});
    await analysisCache(folder, { action: 'clear' }); assert.equal(fs.existsSync(file), false);
    await assert.rejects(() => analysisCache(folder, { action: 'write', signature, key: '../x', result: reply() }));
  });
  await test('50% 成功保底，不足一半报错且保留成功缓存；鉴权和磁盘错误不拆分重付费', async () => {
    const run = async (f, n) => { if (n > 1 || f >= 2) throw Error('超时'); return reply(); };
    assert.equal((await batch.analyzeBatches({ count: 4, batch: 4, cached: {}, run, save: async () => {} })).succeeded, 2);
    const saved = {};
    await assert.rejects(() => batch.analyzeBatches({ count: 5, batch: 4, cached: saved, run, save: async () => {} }), /2\/5/);
    assert.equal(Object.keys(saved).length, 2);
    let calls = 0;
    await assert.rejects(() => batch.analyzeBatches({ count: 4, batch: 4, cached: {}, run: async () => { calls++; throw Error('401'); }, save: async () => {} }), /401/);
    assert.equal(calls, 1);
    await assert.rejects(() => batch.analyzeBatches({ count: 4, batch: 4, cached: {}, run: async () => { calls++; return reply(); }, save: async () => { throw Error('disk full'); } }), /disk full/);
    assert.equal(calls, 2);
  });
  await test('独立模型优先级、设置安全性、局部时间线与图片缩放', () => {
    const cfg = { model: 'global-text', visionModel: 'global-vision' };
    const settings = analysisSettings({ analysisVisionModel: ' local-vision ', analysisTextModel: 'local-text' });
    assert.deepEqual(batch.analysisModels({}, settings, cfg), { visionModel: 'local-vision', textModel: 'local-text' });
    assert.deepEqual(batch.analysisModels({ visionModel: 'override-v', textModel: 'override-t' }, settings, cfg), { visionModel: 'override-v', textModel: 'override-t' });
    assert.deepEqual(batch.analysisModels({}, analysisSettings({ analysisVisionModel: '', analysisTextModel: '' }), cfg), { visionModel: 'global-vision', textModel: 'global-text' });
    assert.deepEqual(analysisSettings({ analysisVisionModel: 'x'.repeat(121), analysisTextModel: 'bad\nname' }), {});
    assert.equal(analysisSettings({ analysisTextModel: 'x'.repeat(120) }).analysisTextModel.length, 120);
    assert.deepEqual(batch.batchChapters([0, 179, 180, 420, 421, 999].map(t => ({ t })), [300]), [{ t: 180 }, { t: 420 }]);
    assert.deepEqual(batch.imageSize(2560, 1920), { width: 1280, height: 960 });
    assert.deepEqual(batch.imageSize(800, 2000), { width: 512, height: 1280 });
    assert.deepEqual(batch.imageSize(400, 300), { width: 400, height: 300 });
  });
  await test('重分析覆盖同 id 并触发长图发布；手改、等待期间手改、旧版本均受保护', async () => {
    const old = { id: 'note', at: '2026-12-01', parent: '旧总结', topic: '物理', files: ['old.png'], sends: [{ ok: true }] };
    let current = { ...old }, builds = 0, exports = 0;
    const opts = { previous: old, analysisAt: '2026-12-09', current: () => current, build: async () => { builds++; return { ...old, id: 'other', at: '2026-12-09', parent: '新总结' }; }, publish: async n => { exports++; current = { ...n, files: [...n.files, `new-${exports}.png`] }; } };
    assert.equal(await refresh.refreshAnalysisNote(opts), true);
    assert.equal(current.id, 'note'); assert.equal(current.analysisAt, '2026-12-09'); assert.equal(current.parent, '新总结'); assert.equal(current.files.at(-1), 'new-1.png'); assert.deepEqual(current.sends, old.sends);
    assert.equal(await refresh.refreshAnalysisNote({ ...opts, previous: { ...old, editedByTeacher: true } }), false);
    current = { ...old };
    assert.equal(await refresh.refreshAnalysisNote({ ...opts, build: async () => { current = { ...old, editedByTeacher: true, parent: '老师心血' }; return old; } }), false);
    assert.equal(current.parent, '老师心血'); assert.equal(exports, 1);
    assert.equal(await refresh.refreshAnalysisNote({ ...opts, previous: { ...old, analysisAt: '2026-12-10' } }), false);
    assert.equal(builds, 1);
  });
  const now = new Date(2026, 11, 9, 16), at = new Date(2026, 11, 9, 14).getTime();
  const student = { id: 's', name: '学生', lastTopic: '物理', tags: [] }, slot = { id: 'slot', studentId: 's', date: '2026-12-09', day: 2, start: 14, len: 1, repeat: true, topic: '物理' };
  const data = { lessons: [], attempts: [], files: [] }, record = { id: 'r', studentId: 's', createdAt: new Date(at).toISOString(), startedAt: at, endedAt: at + 3600000, phase: 'complete' };
  await test('课表零证据不总结；有效录像、作答、主动板书和班组录像准入', () => {
    const due = (d = data, records = [], slots = [slot], students = [student]) => auto.dueLessons(now, slots, students, d, new Set(), records);
    assert.equal(due().length, 0);
    assert.equal(due(data, [record]).length, 1);
    assert.equal(due(data, [{ ...record, phase: 'converting' }]).length, 1);
    assert.equal(due(data, [{ ...record, quiet: true }]).length, 0);
    assert.equal(due(data, [{ ...record, endedAt: at + 119999 }]).length, 0);
    assert.equal(due(data, [{ ...record, phase: 'recording' }]).length, 0);
    assert.equal(due({ ...data, attempts: [{ studentId: 's', at: new Date(at).toISOString() }] }).length, 1);
    assert.equal(due({ ...data, files: [{ studentId: 's', kind: 'board', at: new Date(at).toISOString() }] }).length, 1);
    assert.equal(due({ ...data, files: [{ studentId: 's', kind: 'document', at: new Date(at).toISOString() }] }).length, 0);
    assert.equal(due(data, [{ ...record, studentId: 'group' }], [{ ...slot, studentId: 'group' }], [student, { id: 'group', kind: 'group', members: ['s'] }]).length, 1);
    assert.equal(evidence.validLessonRecording({ ...record, endedAt: at + 120000 }), true);
  });
  await test('静默空录、空总结占位不进发家长；有效回放/非空总结/板书保留', () => {
    assert.equal(deliver.buildBundles([{ ...record, quiet: true }], [student], [], [], []).length, 0);
    assert.equal(deliver.buildBundles([], [student], [{ id: 'l', studentId: 's', date: '2026-12-09', at: now.toISOString(), parent: ' ', summary: '' }], [], []).length, 0);
    assert.equal(deliver.buildBundles([record], [student], [], [], []).length, 1);
    assert.equal(deliver.buildBundles([], [student], [{ id: 'l', studentId: 's', date: '2026-12-09', at: now.toISOString(), parent: '有内容' }], [], []).length, 1);
    assert.equal(deliver.buildBundles([], [student], [], [{ studentId: 's', at: now.toISOString(), kind: 'board' }], []).length, 1);
  });
  await test('单日请假跳过当日、提醒与总结；下周循环保留且可恢复', () => {
    const skipped = { ...slot, skipDates: ['2026-12-09'] };
    assert.equal(schedule.onDate(skipped, now), false);
    assert.equal(schedule.onDate(skipped, new Date(2026, 11, 16)), true);
    assert.equal(auto.dueLessons(now, [skipped], [student], data, new Set(), [record]).length, 0);
    assert.equal(auto.upcoming(new Date(at - 3600000), [skipped], [student], 12, [], new Set()).length, 0);
    assert.equal(schedule.dateKey(schedule.nextSlot([skipped], new Date(at - 3600000)).date), '2026-12-16');
    assert.equal(schedule.onDate({ ...skipped, skipDates: [] }, now), true);
    assert.equal(schedule.nextSlot([{ ...skipped, repeat: false }], new Date(at - 3600000)), undefined);
  });
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
      const body = JSON.parse(raw || '{}'); seen.push(body);
      if (req.url.startsWith('/fallback') && (body.stream || body.response_format)) { res.writeHead(400); res.end('{}'); return; }
      if (req.url === '/nonstream' || req.url.startsWith('/fallback') || req.url === '/chat/completions') { setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: '完成' }, finish_reason: 'stop' }] })); }, req.url === '/nonstream' ? 1200 : 0); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.flushHeaders();
      if (req.url === '/hang') return;
      let n = 0;
      const timer = setInterval(() => {
        res.write('data: ' + JSON.stringify({ model: 'actual-vision', choices: [{ delta: { content: '好' } }] }) + '\n\n');
        if (++n === 5) { clearInterval(timer); res.write('data: [DONE]\n\n'); /* 故意不关闭连接，客户端应及时完成 */ }
      }, 300);
      res.on('close', () => clearInterval(timer));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cfg = { baseUrl: `http://127.0.0.1:${server.address().port}`, key: Buffer.from('local-test-only').toString('base64'), model: 'global' };
  try {
    await test('流式每 chunk 续期，持续输出超过 idle 不误杀，DONE 后连接不关也返回', async () => {
      const t = Date.now(); const r = await ai.request(cfg, '/stream', { method: 'POST', body: '{"stream":true}', idleTimeout: 1000 }, 5000);
      assert.equal(r.choices[0].message.content, '好'.repeat(5)); assert.ok(Date.now() - t >= 1400); assert.ok(Date.now() - t < 3500);
    });
    await test('真正空闲超时、硬总时限和取消及时终止', async () => {
      await assert.rejects(() => ai.request(cfg, '/hang', { method: 'POST', body: '{"stream":true}', idleTimeout: 1000 }, 5000), /空闲超时/);
      await assert.rejects(() => ai.request(cfg, '/stream', { method: 'POST', body: '{"stream":true}', idleTimeout: 1000 }, 650), /响应超时/);
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 80);
      await assert.rejects(() => ai.request(cfg, '/hang', { method: 'POST', signal: ctl.signal }, 5000), /取消|abort/i);
    });
    await test('非流式超过 idle 仍兼容、看图与文本独立模型真实透传', async () => {
      const r = await ai.request(cfg, '/nonstream', { method: 'POST', idleTimeout: 1000 }, 3000); assert.equal(r.choices[0].message.content, '完成');
      for (const model of ['independent-vision', 'independent-text']) {
        const r = await ai.chat(cfg, { model, messages: [{ role: 'user', content: '测试' }], stream: false }, null, '', { delays: [] });
        assert.equal(r.model, model); assert.equal(seen.at(-1).model, model);
      }
    });
    await test('400 依次回退流式和 JSON 参数，保留独立模型选择', async () => {
      const before = seen.length;
      const r = await ai.chat({ ...cfg, baseUrl: cfg.baseUrl + '/fallback' }, { model: 'selected', stream: true, json: true, idleTimeout: 1000, messages: [{ role: 'user', content: '测试' }] }, null, '', { delays: [] });
      assert.equal(r.content, '完成'); assert.equal(r.model, 'selected');
      assert.deepEqual(seen.slice(before).map(b => [!!b.stream, !!b.response_format, b.model]), [[true, true, 'selected'], [false, true, 'selected'], [false, false, 'selected']]);
    });
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  console.log(`\nv190-ai-deliver: ${passed} 组通过`);
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
