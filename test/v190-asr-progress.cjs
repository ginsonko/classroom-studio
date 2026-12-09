'use strict';
/**
 * 1.9.0 离线语音组件下载全过程可视化专项验收（本地模拟慢速下载站，零外网、零扣费）：
 * 验证：回放页未装引导卡 → 一键下载 → 顶栏实时进度胶囊 + 回放页大进度条（百分比/MB/步骤）→ 装完自动隐藏并弹完成通知。
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const out = path.join(process.env.CS_TEST_OUT || path.join(__dirname, '../.out'), 'v190-asr-prog-' + Date.now());
const DATA = path.join(out, 'data');
fs.mkdirSync(DATA, { recursive: true });
const shotDir = process.env.CS_V190_SHOTS || out;
fs.mkdirSync(shotDir, { recursive: true });

// 准备 3 个小模型二进制（合计 ~2.4 MB，节流发包约 2.5 秒让前端清晰观察到真实下载进度与速度）
const mkBuf = (len, fill) => Buffer.alloc(len, fill);
const bModel = mkBuf(2 * 1024 * 1024, 0x41);
const bTok = mkBuf(128 * 1024, 0x42);
const bVad = mkBuf(256 * 1024, 0x43);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const fakeFiles = [
  { file: 'silero_vad.onnx', kind: 'model', label: '静音检测模型', buf: bVad, size: bVad.length, sha256: sha(bVad) },
  { file: 'tokens.txt', kind: 'model', label: '识别词表', buf: bTok, size: bTok.length, sha256: sha(bTok) },
  { file: 'model.int8.onnx', kind: 'model', label: '语音识别模型（模拟 2 MB）', buf: bModel, size: bModel.length, sha256: sha(bModel) },
];

// 本地慢速流式 HTTP 服务，每块发 64 KB 间隔 60ms，制造真实下载速率与中间百分比
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
  const f = fakeFiles.find((x) => x.file === name);
  if (!f) { res.writeHead(404); res.end(); return; }
  const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = r ? Number(r[1]) : 0;
  const end = r && r[2] ? Number(r[2]) : f.buf.length - 1;
  const slice = f.buf.subarray(start, end + 1);
  if (r) {
    res.writeHead(206, { 'Content-Length': slice.length, 'Content-Range': `bytes ${start}-${end}/${f.buf.length}`, 'Accept-Ranges': 'bytes' });
  } else {
    res.writeHead(200, { 'Content-Length': slice.length, 'Accept-Ranges': 'bytes' });
  }
  let off = 0;
  const chunk = 64 * 1024;
  const tick = () => {
    if (res.destroyed) return;
    if (off >= slice.length) { res.end(); return; }
    res.write(slice.subarray(off, Math.min(slice.length, off + chunk)));
    off += chunk;
    setTimeout(tick, 60);
  };
  tick();
});

process.env.CS_TEST = '1';
process.env.CS_DATA_DIR = DATA;

const electron = require('electron');
const { app } = electron;
const errors = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (_ev, d) => { if (d?.level >= 3) errors.push(d.message); });
  wc.on('render-process-gone', (_ev, d) => errors.push('renderer-gone:' + d.reason));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000, what = '') => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const v = await fn(); if (v) return v; } catch { /* wait */ }
    await sleep(80);
  }
  throw new Error('Timeout: ' + what);
};

server.listen(0, '127.0.0.1', () => {
  const base = `http://127.0.0.1:${server.address().port}/`;
  process.env.CS_ASR_SETUP = JSON.stringify({
    platform: 'win32-x64',
    proxies: [],
    files: fakeFiles.map(({ buf, ...rest }) => ({ ...rest, urls: [base + rest.file] })),
  });
  require('../electron/main.cjs');

  const timer = setTimeout(() => { console.error('GLOBAL TIMEOUT v190-asr-progress'); app.exit(1); }, 60000);
  (async () => {
    const api = await until(() => globalThis.classroomStudioTest, 20000, 'api');
    // 跳过真实 native addon 检查（只测下载进度链路与 UI 展示）
    api.asr.setup.verify = async () => {
      // 补齐 sherpa-onnx-node 目录以便 paths() 判定 installed=true
      fs.mkdirSync(path.join(DATA, 'tools', 'asr', 'node_modules', 'sherpa-onnx-node'), { recursive: true });
    };
    const teacher = api.windows.get('teacher');
    const left = Math.min(...electron.screen.getAllDisplays().map((d) => d.bounds.x)) - 4200;
    teacher.setBounds({ x: left, y: 40, width: 1440, height: 900 });
    teacher.showInactive();
    await until(() => teacher.webContents.executeJavaScript('!!window.__studioQA'), 20000, 'teacher QA');
    const T = (code) => teacher.webContents.executeJavaScript(`(async () => { const Q = window.__studioQA; ${code} })()`);

    await T(`Q.account.useAccount.setState({ checked: true, panel: null }); Q.useStore.getState().set({ page: 'replay', aiOpen: false }); return true`);
    await T(`window.__toasts = []; Q.useToast.subscribe((s) => { for (const x of s.list) if (!window.__toasts.includes(x.message)) window.__toasts.push(x.message); }); return true`);

    // 1. 回放页未装语音组件时，应一眼看到引导卡与一键下载按钮
    const idleText = await until(() => T(`const el = document.querySelector('[data-qa="asr-replay-card"]'); return el ? el.innerText : null`), 8000, '回放页未装引导卡');
    assert.match(idleText, /未安装离线语音组件[\s\S]*一键下载语音组件/, '引导卡应说明用途并提供一键下载: ' + idleText);
    assert.equal(await T(`return !!document.querySelector('[data-qa="asr-top-chip"]')`), false, '未开始下载时顶栏不占位');
    console.log('PASS [1] 回放页未装语音组件引导卡可见，顶栏平时零占位');

    // 2. 点击「一键下载语音组件」→ 顶栏胶囊与回放页大进度条同步出现并实时推进百分比
    await T(`document.querySelector('[data-qa="asr-card-install"]').click(); return true`);
    const runningSnap = await until(() => T(`
      const chip = document.querySelector('[data-qa="asr-top-chip"]');
      const card = document.querySelector('[data-qa="asr-replay-card"]');
      if (!chip || !card) return null;
      const pct = card.innerText.match(/(\\d+)%/);
      if (!pct || Number(pct[1]) < 5) return null;
      return { chip: chip.innerText, card: card.innerText };
    `), 10000, '顶栏胶囊与回放页实时进度');
    assert.match(runningSnap.chip, /下载语音组件/, '顶栏出现下载胶囊: ' + runningSnap.chip);
    assert.match(runningSnap.card, /MB/, '回放页进度卡展示 MB 大小: ' + runningSnap.card);

    // 点开顶栏胶囊，截一张实时进度图供人工审片
    await T(`document.querySelector('[data-qa="asr-top-chip"]').click(); return true`);
    await until(() => T(`return !!document.querySelector('[data-qa="asr-top-pop"]')`), 4000, '展开顶栏进度弹层');
    await sleep(120);
    const png = await teacher.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, '1.9.0-语音组件下载进度实机图.png'), png.toPNG());
    console.log('PASS [2] 顶栏进度胶囊 + 悬浮详情弹层 + 回放页进度条实时同步', JSON.stringify({ chip: runningSnap.chip.replace(/\s+/g, ' ') }));

    // 3. 等待下载完成：顶栏胶囊和回放页卡片自动隐藏，并弹出完成通知
    await until(() => T(`return !document.querySelector('[data-qa="asr-top-chip"]') && !document.querySelector('[data-qa="asr-replay-card"]')`), 15000, '装完自动隐藏进度条');
    const toasts = await T(`return window.__toasts`);
    assert.ok(toasts.some((m) => /离线语音组件装好了/.test(m)), '完成后应弹出明确通知: ' + JSON.stringify(toasts));
    assert.equal(errors.length, 0, '零严重渲染错误: ' + errors.join('; '));
    console.log('PASS [3] 下载完成自动隐藏顶栏与卡片，并弹出完成通知');

    clearTimeout(timer);
    server.close();
    try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* ignore */ }
    console.log('ALL PASS v190-asr-progress');
    app.exit(0);
  })().catch((err) => {
    clearTimeout(timer);
    server.close();
    console.error('FAIL v190-asr-progress:', err);
    app.exit(1);
  });
});
