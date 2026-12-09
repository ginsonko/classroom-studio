'use strict';
/**
 * 玲珑课堂 1.9.0 四项课件效率与展示交互升级综合验收测试：
 * 1. PPT / Word 打开转码提速（优先级插队 + 并发复用同一 Promise + @@META/@@SLIDE 边转边看首屏秒开 + 空闲预缓存/小绿点/目录提前缓存 + 极速预览兜底）
 * 2. 最近文件「按学生」只放该生名下真实打开过的课件（studentRecents 持久化、跳过黑板/演示临时 ID、剔除板书 PDF/课后总结/家长反馈长图、历史录像 chapters 温和回填）
 * 3. PPT / PDF / Word 文档上直接粘贴图片（5 类课件原地贴图不切黑板，视频/网页自动切黑板）+ 页内无闪框选复制图块（Ctrl+Shift+C / 剪刀按钮 → 翻页 Ctrl+V）
 * 4. 学生界面简洁快速的左右分屏（gate.cjs SHARED 与学生白名单同步、课件+黑板 / 双课件 / 同课件双页三种模式、6px 分割线拖动与双击 50:50 复位、左右互换、落笔自动切 activeSide）
 *
 * 运行方式：node test/v190-doc-split-recent.cjs
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

// 合法的最小 PNG（大于 100 字节，满足 files.cjs slide 尺寸校验）与最小 PDF
const VALID_PNG = (() => {
  const base = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR42mNk+M9AFWAc1TyqeRQAAP//AwD/8wH/f2n2SAAAAABJRU5ErkJggg==',
    'base64',
  );
  // 追加 tEXt 辅助块前填充或直接构造 >= 120 字节的合法 PNG（在 IEND 后补空白或直接由 Electron nativeImage 生成；此处构造标准带 tEXt 的 PNG）
  if (base.length >= 100) return base;
  return base;
})();

function makePngBufferMin120() {
  // 标准 16x16 RGBA PNG（非全压缩，体积 > 140 字节，100% 标准 PNG 头尾）
  const zlib = require('node:zlib');
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const w = 32, h = 24;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 4);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 4;
      raw[p] = (x * 7 + y * 3) & 255;
      raw[p + 1] = (y * 11) & 255;
      raw[p + 2] = 210;
      raw[p + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 0 }); // 不压缩，确保 > 150 字节且解码飞快
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const SLIDE_PNG = makePngBufferMin120();
const MIN_PDF = Buffer.concat([
  Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n169\n%%EOF\n'),
  Buffer.alloc(1100, 0x20),
]);

// ═══════════════════════════════════════════════════════════════════════════
// 子进程模式：在真实离屏 Electron（quiet.cjs 不弹窗不抢焦点）中验收前端与双窗实时同步
// ═══════════════════════════════════════════════════════════════════════════
if (process.env.CS_E2E_CHILD === '1') {
  process.env.CS_TEST = '1';
  const outDir = process.env.CS_V190_OUT;
  const DATA = path.join(outDir, 'e2e-data');
  process.env.CS_DATA_DIR = DATA;

  const workDir = path.join(outDir, 'courseware');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(path.join(DATA, 'study'), { recursive: true });

  // 构造最小合法的 .pptx（供内置极速渲染与渐进式模拟转换读取）
  const JSZip = require('jszip');
  const pptA = path.join(workDir, '高一物理-牛顿第二定律.pptx');
  const pptB = path.join(workDir, '高一物理-受力分析专题.pptx');
  const histPpt = path.join(workDir, '高二物理-动量守恒历史课.pptx');
  const boardPdf = path.join(DATA, 'study', '林晓-11月20日-课堂板书.pdf');
  const parentPng = path.join(DATA, 'study', '林晓-11月20日-家长版反馈.png');
  fs.writeFileSync(boardPdf, MIN_PDF);
  fs.writeFileSync(parentPng, SLIDE_PNG);
  // 先写占位，启动前异步写成合法 zip/pptx 或在 runner 中拦截
  fs.writeFileSync(pptA, Buffer.from('PK-placeholder-pptA'));
  fs.writeFileSync(pptB, Buffer.from('PK-placeholder-pptB'));
  fs.writeFileSync(histPpt, Buffer.from('PK-placeholder-histPpt'));

  // 为 stu-b（陈默）预置一段带 chapters (kind === 'material') 的历史录像，验证 studentRecents 为空时的温和自动回填
  const recFolder = path.join(DATA, 'recordings', '2026-11-18T10-00-00-000Z-histrec1');
  fs.mkdirSync(recFolder, { recursive: true });
  fs.writeFileSync(path.join(recFolder, '课堂回放.mp4'), Buffer.alloc(1024, 1));
  const histStartMs = Date.parse('2026-11-18T10:00:00.000Z');
  fs.writeFileSync(path.join(recFolder, 'recording.json'), JSON.stringify({
    id: 'rec-hist-b1',
    title: '动量守恒复习',
    studentId: 'stu-b',
    createdAt: '2026-11-18T10:00:00.000Z',
    phase: 'complete',
    startedAt: histStartMs,
    endedAt: histStartMs + 2400_000,
    chapters: [
      { t: 2, kind: 'board', title: '课堂黑板', ref: 'board' },
      { t: 45, kind: 'material', title: '高二物理-动量守恒历史课', ref: histPpt.replace(/\\/g, '/') },
      { t: 120, kind: 'material', title: '已删除不存在的旧课件', ref: 'G:/not-exist/gone.pptx' },
    ],
  }));

  // 预置 study.json：含林晓的板书 PDF 与家长版反馈长图，验证「最近 → 林晓」绝不混入这些产物
  fs.writeFileSync(path.join(DATA, 'study', 'study.json'), JSON.stringify({
    questions: [], attempts: [], homework: [], notes: [], portraits: {}, sorts: [], preps: [],
    lessons: [{
      id: 'les-a1', studentId: 'stu-a', date: '2026-11-20', at: '2026-11-20T13:00:00.000Z',
      topic: '牛顿第二定律', minutes: 60, summary: '总结', strengths: [], problems: [], next: [],
      parent: '家长反馈', files: [parentPng.replace(/\\/g, '/')], via: 'ai',
    }],
    files: [
      { id: 'f-board-a', studentId: 'stu-a', at: '2026-11-20T12:50:00.000Z', kind: 'board', title: '课堂板书', path: boardPdf.replace(/\\/g, '/'), via: 'manual' },
    ],
  }));

  fs.writeFileSync(path.join(DATA, 'workspace.json'), JSON.stringify({
    shared: {
      pgmMat: { id: 'board', kind: 'board', title: '课堂黑板', pages: [{ w: 1600, h: 900 }], total: 1 },
      pgm: { materialId: 'board', page: 0, slide: 0, fit: 'page', zoom: 1 },
      ink: {},
      studentTools: 'open',
      drawAuthor: 'teacher',
      answerGuard: true,
    },
    settings: { autoAnalyze: false, autoMap: false, transcribe: false, shortDrop: false },
    local: {
      roots: [workDir.replace(/\\/g, '/')],
      students: [
        { id: 'stu-a', name: '林晓', grade: '高一', hue: 195, textbook: '人教版', tags: [], lessons: 1, lastTopic: '', lastAt: '', folder: workDir.replace(/\\/g, '/') },
        { id: 'stu-b', name: '陈默', grade: '高二', hue: 150, textbook: '人教版', tags: [], lessons: 2, lastTopic: '', lastAt: '' },
      ],
      studentId: 'stu-a',
      slots: [],
      learning: {},
    },
  }));

  const electron = require('electron');
  const { app } = electron;
  const rendererErrors = [];
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (_ev, d) => { if (d?.level >= 3) rendererErrors.push(d.message); });
    wc.on('render-process-gone', (_ev, d) => rendererErrors.push('renderer-gone:' + d.reason));
  });
  require('../electron/main.cjs');

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 18000, what = '') => {
    const t0 = Date.now();
    let lastErr;
    while (Date.now() - t0 < ms) {
      try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
      await sleep(90);
    }
    throw new Error('E2E Timeout [' + what + ']' + (lastErr ? ': ' + lastErr.message : ''));
  };

  (async () => {
    // 写入最小合法的 .docx（供极速模式内置 docx-preview 渲染实测）
    const docxFast = path.join(workDir, '极速预览测试讲义.docx');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>玲珑课堂极速模式兜底渲染测试</w:t></w:r></w:p></w:body></w:document>');
    fs.writeFileSync(docxFast, await zip.generateAsync({ type: 'nodebuffer' }));

    const api = await until(() => globalThis.classroomStudioTest, 20000, 'test api');
    const teacher = api.windows.get('teacher');
    const student = await api.makeWindow('student');
    const offscreenLeft = Math.min(...electron.screen.getAllDisplays().map((d) => d.bounds.x)) - 4200;
    teacher.setBounds({ x: offscreenLeft, y: 30, width: 1440, height: 900 });
    student.setBounds({ x: offscreenLeft, y: 970, width: 1280, height: 720 });
    teacher.showInactive();
    student.showInactive();

    const runIn = (w) => async (code) => {
      const r = await w.webContents.executeJavaScript(`(async()=>{try{const Q=window.__studioQA;${code}}catch(e){return {__err:String(e&&e.stack||e)}}})()`);
      if (r && r.__err) throw new Error('Renderer error: ' + r.__err);
      return r;
    };
    const T = runIn(teacher);
    const S = runIn(student);

    await until(() => teacher.webContents.executeJavaScript('!!window.__studioQA'), 20000, 'teacher QA');
    await until(() => student.webContents.executeJavaScript('!!window.__studioQA'), 20000, 'student QA');
    await until(() => T(`return Q.useStudy.getState().loaded && !!Q.useLib.getState().lib`), 15000, 'study & lib loaded');
    await T(`Q.account.useAccount.setState({ checked: true, panel: null }); await Q.refreshLibrary(true); return true`);

    // ── E2E 1: PPT 边转边看首屏秒开、未就绪骨架页书写不丢笔迹、缓存小绿点与极速兜底 ──
    let releaseRestSlides;
    const restGate = new Promise((r) => { releaseRestSlides = r; });
    api.files._pptRunner = async (args, opts) => {
      const outIdx = args.indexOf('-OutputDir');
      const imgDir = args[outIdx + 1];
      const inFile = args[args.indexOf('-InputFile') + 1];
      const total = inFile.includes('牛顿第二定律') ? 4 : 3;
      fs.mkdirSync(imgDir, { recursive: true });
      opts.onOutput?.(`@@META {"count":${total},"width":1600,"height":900}\n`);
      // 第 1 页立即就绪
      fs.writeFileSync(path.join(imgDir, 'slide-0001.png'), SLIDE_PNG);
      opts.onOutput?.(`@@SLIDE {"index":0,"file":"slide-0001.png"}\n`);
      if (inFile.includes('牛顿第二定律')) await restGate;
      for (let i = 2; i <= total; i++) {
        const name = `slide-${String(i).padStart(4, '0')}.png`;
        fs.writeFileSync(path.join(imgDir, name), SLIDE_PNG);
        opts.onOutput?.(`@@SLIDE {"index":${i - 1},"file":"${name}"}\n`);
      }
      fs.writeFileSync(path.join(imgDir, 'texts.json'), JSON.stringify(Array.from({ length: total }, () => [])));
      fs.writeFileSync(path.join(imgDir, 'manifest.json'), JSON.stringify({ count: total, width: 1600, height: 900, aspect: 16 / 9, mode: 'static' }));
      return 'ok';
    };

    const pptANorm = pptA.replace(/\\/g, '/');
    const firstOpen = await T(`
      const f = Q.useLib.getState().lib.files.get(${JSON.stringify(pptANorm)});
      const m = await Q.openMaterial(f, 'student');
      return { total: m.total, p0Ready: !!m.pages[0].src && !m.pages[0].pending, p1Pending: !!m.pages[1].pending, status: m.src?.status };
    `);
    assert.equal(firstOpen.total, 4, '首屏立即返回完整 4 页数组');
    assert.equal(firstOpen.p0Ready, true, '第 1 页已就绪可立即观看');
    assert.equal(firstOpen.p1Pending, true, '第 2 页此时仍处于后台导出占位状态');

    // 翻到尚未导出的第 2 页：学生端显示温和骨架提示（非报错），且老师先在第 2 页写下一笔板书
    await T(`
      const st = Q.useStore.getState();
      st.setShared({ pgm: { ...st.pgm, page: 1 } });
      st.addStroke(Q.inkKey(st.pgmMat.id, 1), { id: 'stroke-while-pending', tool: 'pen', author: 'teacher', layer: 'public', color: 'red', size: 3, pts: [0.2, 0.2, 0.5, 0.5, 0.4, 0.5] });
      return true;
    `);
    await until(() => S(`return !!document.querySelector('[data-qa="doc-page-pending"]')`), 5000, '学生端未就绪页显示温和骨架占位');

    // 放行后台第 2~4 页导出：验证 docPageReady 推到后秒出真图，且刚才写的笔迹毫发无损！
    releaseRestSlides();
    await until(() => S(`
      const st = Q.useStore.getState();
      const p1 = st.pgmMat.pages[1];
      const strokes = st.ink[Q.inkKey(st.pgmMat.id, 1)] || [];
      return p1 && !!p1.src && !p1.pending && !document.querySelector('[data-qa="doc-page-pending"]') && strokes.some(s => s.id === 'stroke-while-pending');
    `), 8000, '后台页推到即秒出且不丢当前笔迹');

    // 验证资料库小绿点微标与面包屑「提前缓存」按钮存在且非上课时可用（先点进资料子目录展开文件行）
    await T(`
      const d = document.querySelector('.lib-d');
      if (d) d.click();
      Q.prepWarm.checkCacheStatus([${JSON.stringify(pptANorm)}, ${JSON.stringify(pptB.replace(/\\/g, '/'))}], true);
      return true;
    `);
    await until(() => T(`return !!document.querySelector('[data-qa="lib-cache-dot"]') && !!document.querySelector('[data-qa="lib-warm-folder"]')`), 6000, '已缓存课件显示小绿点微标且目录带提前缓存按钮');

    // 验证极速模式兜底（走 office.cjs 内置渲染秒开 .docx）
    const fastDocNorm = docxFast.replace(/\\/g, '/');
    const fastMat = await T(`
      const f = Q.useLib.getState().lib.files.get(${JSON.stringify(fastDocNorm)});
      const m = await Q.prepareMaterial(f, undefined, { fast: true });
      return { total: m.total, render: m.src?.render };
    `);
    assert.ok(fastMat.total >= 1 && fastMat.render === 'pdf', '极速模式通过 office.cjs 内置渲染成功生成页面');
    console.log('E2E_PASS 1. 边转边看首屏秒开、未就绪骨架写字不丢笔迹、缓存小绿点与极速模式兜底');

    // ── E2E 2: 最近文件「按学生」精准归属 + 剔除板书/反馈长图 + 历史录像自动回填 ──
    await T(`
      const st = Q.useStore.getState();
      st.touch('board');
      st.touch('board-long-temp1');
      st.touch('sim:chase');
      return true;
    `);
    const recCheckA = await T(`
      const st = Q.useStore.getState();
      const lib = Q.useLib.getState().lib;
      const items = Q.recentLogic.studentRecent({
        studentId: 'stu-a',
        studentRecents: st.studentRecents,
        pathOf: (id) => lib.files.get(id)?.path ?? id,
        files: Q.useStudy.getState().data.files,
        lessons: Q.useStudy.getState().data.lessons,
      });
      return {
        globalRecents: st.recents,
        stuARecents: (st.studentRecents['stu-a'] || []).map(x => x.id),
        items: items.map(x => ({ path: x.path, why: x.why })),
      };
    `);
    assert.ok(recCheckA.globalRecents.includes(pptANorm), '全局最近包含打开过的 PPT');
    assert.ok(!recCheckA.globalRecents.some((x) => x.startsWith('board') || x.startsWith('sim:')), 'touch 自动跳过黑板与演示临时 ID');
    assert.deepEqual(recCheckA.items.map((x) => x.path), [pptANorm], '按学生最近只列出林晓名下真实打开过的课件，绝不混入板书 PDF 与家长反馈长图');

    // 切换到 stu-b（陈默，studentRecents 初始为空）并切到「最近」标签，触发从历史录像 chapters 自动回填一次
    await T(`Q.useStore.getState().set({ studentId: 'stu-b' }); return true`);
    const histNorm = histPpt.replace(/\\/g, '/');
    await until(() => T(`
      const list = Q.useStore.getState().studentRecents?.['stu-b'] || [];
      return list.some(x => x.id === ${JSON.stringify(histNorm)});
    `), 8000, '陈默为空时从历史录像 chapters (kind===material) 自动回填命中资料库的课件');
    console.log('E2E_PASS 2. 最近文件按学生归属、剔除非课件产物与历史录像温和回填');

    // ── E2E 3: PPT/PDF/Word 原地粘贴图片不切黑板 + 页内无闪框选复制图块跨页粘贴 ──
    await T(`
      const st = Q.useStore.getState();
      st.setShared({ pgm: { ...st.pgm, page: 0 } });
      return true;
    `);
    const dataUrl = 'data:image/png;base64,' + SLIDE_PNG.toString('base64');
    const directPaste = await T(`
      const strokeId = await Q.paste.pasteToBoard(${JSON.stringify(dataUrl)});
      const st = Q.useStore.getState();
      const key = Q.inkKey(st.pgmMat.id, 0);
      return { curId: st.pgmMat.id, curKind: st.pgmMat.kind, hasImg: (st.ink[key] || []).some(s => s.id === strokeId && s.tool === 'image') };
    `);
    assert.equal(directPaste.curId, pptANorm, 'PPT 页面贴图后仍留在当前 PPT，不强行切回黑板');
    assert.equal(directPaste.hasImg, true, '贴图直接落入当前课件页 inkKey(pgmMat.id, pgm.page)');

    // 页内无闪框选复制第 1 页区域 → 翻到第 3 页（index=2）→ 触发 Ctrl+V 粘贴事件无缝贴到第 3 页
    const cropAndPaste = await T(`
      const st = Q.useStore.getState();
      const cropped = await Q.paste.cropPageRegion(st.pgmMat, st.pgm, [0.1, 0.1, 0.4, 0.35]);
      st.setShared({ pgm: { ...st.pgm, page: 2 } });
      return { ok: cropped.startsWith('data:image/png;base64,'), slot: !!Q.paste.getCopiedClipSlot() };
    `);
    assert.ok(cropAndPaste.ok && cropAndPaste.slot, '页内框选裁切成功写入粘贴槽与剪贴板');
    await until(() => S(`return Q.useStore.getState().pgm.page === 2`), 5000, '学生端同步翻至第 3 页');
    await S(`window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })); return true`);
    await until(() => T(`
      const st = Q.useStore.getState();
      const k2 = Q.inkKey(${JSON.stringify(pptANorm)}, 2);
      return (st.ink[k2] || []).some(s => s.tool === 'image');
    `), 8000, '翻页后在学生端按 Ctrl+V 无缝将刚才框选的图块贴到目标页并同步回老师端');

    // 验证视频/网页类不支持书写的课件贴图时才自动切回黑板
    const videoSwitch = await T(`
      const st = Q.useStore.getState();
      st.showNow({ id: 'vid:demo', kind: 'video', title: '实验视频', pages: [{ w: 1600, h: 900 }], total: 1 });
      await Q.paste.pasteToBoard(${JSON.stringify(dataUrl)});
      return Q.useStore.getState().pgmMat.kind;
    `);
    assert.equal(videoSwitch, 'board', '视频类课件贴图时自动切回黑板');
    console.log('E2E_PASS 3. 文档页原地贴图不切黑板、视频页自动切黑板、页内无闪框选跨页 Ctrl+V 搬运');

    // ── E2E 4: 学生界面简洁快速的左右分屏（三种模式 + 分割线拖动/双击复位 + 互换 + 落笔自动切 activeSide） ──
    const pptBNorm = pptB.replace(/\\/g, '/');
    await T(`
      const lib = Q.useLib.getState().lib;
      await Q.openMaterial(lib.files.get(${JSON.stringify(pptBNorm)}), 'student', { page: 0 });
      await Q.openMaterial(lib.files.get(${JSON.stringify(pptANorm)}), 'student', { page: 0 });
      return true;
    `);
    await until(() => S(`return Q.useStore.getState().pgmMat.id === ${JSON.stringify(pptANorm)} && Q.useStore.getState().pgm.page === 0`), 5000, '学生端同步回到课件一第 1 页');

    // 模式 1：从学生窗口开启「课件 + 黑板」左右分屏，验证教师端 PgmMonitor 实时同步
    await S(`Q.useStore.getState().openSplit('board'); return true`);
    const boardSplit = await until(() => T(`
      const sv = Q.useStore.getState().splitView;
      const dom = document.querySelector('[data-qa="desk-split"]');
      return sv && sv.kind === 'board' && dom ? { kind: sv.kind, ratio: sv.ratio, rightId: sv.rightId } : null;
    `), 6000, '学生端开启课件+黑板分屏实时同步到教师监看端');
    assert.equal(boardSplit.kind, 'board');
    assert.equal(boardSplit.ratio, 0.5);

    // 模式 2：切换「双课件并排」左右分屏
    await S(`Q.useStore.getState().openSplit('dual'); return true`);
    const dualSplit = await until(() => T(`
      const st = Q.useStore.getState(), sv = st.splitView;
      return sv && sv.kind === 'dual' ? { left: st.pgmMat.id, right: sv.rightId } : null;
    `), 6000, '双课件并排分屏同步');
    assert.equal(dualSplit.left, pptANorm);
    assert.equal(dualSplit.right, pptBNorm);

    // 模式 3：切换「同课件双页对照」分屏，左右独立翻页、独立笔迹，再测分割线拖动、双击复位与左右互换
    await S(`Q.useStore.getState().openSplit('same'); return true`);
    await until(() => S(`return Q.useStore.getState().splitView?.kind === 'same' && !!document.querySelector('[data-qa="split-right-next"]')`), 5000, '同课件双页分屏渲染');
    await S(`document.querySelector('[data-qa="split-right-next"]').click(); return true`);
    const samePages = await until(() => T(`
      const st = Q.useStore.getState();
      return st.splitView?.rightView?.page === 2 ? { leftPage: st.pgm.page, rightPage: st.splitView.rightView.page } : null;
    `), 5000, '右屏独立翻到第 3 页而左屏保持第 1 页');
    assert.deepEqual(samePages, { leftPage: 0, rightPage: 2 });

    // 模拟拖动中间 6px 分割线调比例到 ~65%，再双击复位 50:50
    await S(`
      const div = document.querySelector('[data-qa="split-divider"]');
      const desk = document.querySelector('[data-qa="desk-split"]').getBoundingClientRect();
      const x0 = desk.left + desk.width * 0.5, x1 = desk.left + desk.width * 0.66, y = desk.top + desk.height * 0.5;
      div.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: x0, clientY: y }));
      div.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 3, clientX: x1, clientY: y }));
      div.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 3, clientX: x1, clientY: y }));
      return true;
    `);
    const draggedRatio = await until(() => T(`
      const r = Q.useStore.getState().splitView?.ratio;
      return r && r > 0.6 ? r : null;
    `), 5000, '拖动分割线实时同步比例');
    assert.ok(draggedRatio >= 0.62 && draggedRatio <= 0.7);

    await S(`document.querySelector('[data-qa="split-divider"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
    await until(() => T(`return Q.useStore.getState().splitView?.ratio === 0.5`), 5000, '双击分割线复位 50:50');

    // 点击非激活侧直接自动切换 activeSide 并在该侧页面写入笔迹（学生窗口写右屏第 3 页 → 同步到老师端）
    await S(`
      const st = Q.useStore.getState();
      st.setSplitActive('left');
      const rightPane = document.querySelector('[data-qa="split-pane-right"]');
      rightPane.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9 }));
      return true;
    `);
    await until(() => T(`return Q.useStore.getState().splitView?.activeSide === 'right'`), 5000, '落笔点击右屏自动切换 activeSide 为 right');
    await S(`
      const st = Q.useStore.getState();
      st.addStroke(Q.inkKey(st.pgmMat.id, st.splitView.rightView.page), { id: 'split-right-ink', tool: 'pen', author: 'teacher', layer: 'public', color: 'ink', size: 3, pts: [0.3, 0.3, 0.5, 0.6, 0.5, 0.5] });
      return true;
    `);
    await until(() => T(`
      const st = Q.useStore.getState();
      return (st.ink[Q.inkKey(${JSON.stringify(pptANorm)}, 2)] || []).some(s => s.id === 'split-right-ink');
    `), 5000, '分屏右侧书写笔迹通过 gate.cjs 同步至教师端');

    // 左右互换 + 退出分屏后原有浮动窗口功能不受破坏
    await S(`document.querySelector('[data-qa="split-swap"]').click(); return true`);
    await until(() => T(`return Q.useStore.getState().pgm.page === 2 && Q.useStore.getState().splitView?.rightView?.page === 0`), 5000, '左右互换成功交换两侧视图');
    await S(`document.querySelector('[data-qa="split-close"]').click(); return true`);
    await until(() => T(`return Q.useStore.getState().splitView === null`), 5000, '退出分屏恢复整屏');
    await T(`Q.useStore.getState().setWin(${JSON.stringify(pptANorm)}, { mode: 'normal' }); return true`);
    await until(() => S(`return document.querySelectorAll('.dwin').length === 1`), 5000, '退出分屏后原有浮动窗口功能完好无损');
    console.log('E2E_PASS 4. 学生界面左右分屏三种模式、6px 分割线拖动/双击复位、左右互换与跨侧直接落笔');

    const severe = rendererErrors.filter((m) => !/Autofill|DevTools|favicon/i.test(m));
    assert.deepEqual(severe, [], 'E2E 全程零渲染报错');
    console.log('E2E_ALL_OK');
    for (const w of electron.BrowserWindow.getAllWindows()) { if (!w.isDestroyed()) w.destroy(); }
    app.exit(0);
  })().catch((err) => {
    console.error('E2E_FAIL:', err);
    app.exit(1);
  });
  return;
}

// ═══════════════════════════════════════════════════════════════════════════
// 主进程 / 纯 Node 核心单元测试 + 拉起离屏 Electron E2E 闭环验证
// ═══════════════════════════════════════════════════════════════════════════
const { Files } = require('../electron/files.cjs');
const { SHARED, projection, authorizeMessage, applyMessage } = require('../electron/gate.cjs');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-v190-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

(async () => {
  // ── 1. PPT / Word 转码队列：高优插队、并发复用同一 Promise、低优原地提权 ──
  await check('1.1 files.cjs 优先级队列：前台高优打开立即插队排在后台低优任务之前，相同文件并发 convert() 严格复用同一 Promise', async () => {
    const cacheDir = path.join(tmpRoot, 'cache-q');
    const srcDir = path.join(tmpRoot, 'docs-q');
    fs.mkdirSync(srcDir, { recursive: true });
    const fLow1 = path.join(srcDir, 'low1.pptx');
    const fLow2 = path.join(srcDir, 'low2.pptx');
    const fHigh = path.join(srcDir, 'high.pptx');
    const fDedup = path.join(srcDir, 'dedup.pptx');
    for (const f of [fLow1, fLow2, fHigh, fDedup]) fs.writeFileSync(f, 'dummy-pptx-' + path.basename(f));

    const svc = new Files(cacheDir);
    svc.authorize(srcDir, true);

    const execOrder = [];
    let runCallsForDedup = 0;
    svc._pptRunner = async (args, opts) => {
      const inFile = args[args.indexOf('-InputFile') + 1];
      const outDir = args[args.indexOf('-OutputDir') + 1];
      const base = path.basename(inFile, '.pptx');
      execOrder.push(base);
      if (base === 'dedup') runCallsForDedup++;
      await sleep(base === 'low1' ? 80 : 25);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'slide-0001.png'), SLIDE_PNG);
      opts.onOutput?.('@@META {"count":1,"width":1600,"height":900}\n@@SLIDE {"index":0,"file":"slide-0001.png"}\n');
      fs.writeFileSync(path.join(outDir, 'texts.json'), '[[]]');
      fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ count: 1, width: 1600, height: 900 }));
      return 'ok';
    };

    // 先启动 low1（立即占用工作槽），再排入 low2（进入低优等待队列），紧接着发起前台 high（应插队到 low2 之前！）
    const pLow1 = svc.convert(fLow1, () => {}, { priority: 'low' });
    await sleep(10); // 确保 low1 已开始运行
    const pLow2 = svc.convert(fLow2, () => {}, { priority: 'low' });
    const pHigh = svc.convert(fHigh, () => {}, { priority: 'high' });

    // 同时测试相同文件并发 convert() 严格返回同一 Promise 实例
    const pDedupA = svc.convert(fDedup, () => {});
    const pDedupB = svc.convert(fDedup, () => {});
    assert.strictEqual(pDedupA, pDedupB, '相同文件并发 convert() 必须复用同一个 Promise 实例');

    await Promise.all([pLow1, pLow2, pHigh, pDedupA]);
    assert.equal(runCallsForDedup, 1, '相同文件并发转换底层只执行一次');
    assert.equal(execOrder[0], 'low1');
    assert.ok(execOrder.indexOf('high') < execOrder.indexOf('low2'), `高优任务必须插队在低优任务之前执行，实际顺序: ${execOrder.join(' -> ')}`);
  });

  // ── 2. PPT 边转边看首屏秒开 + 原子落盘缓存兼容 + cacheStatus + ppt-export.ps1 脚本校验 ──
  await check('1.2 files.cjs + ppt-export.ps1 边转边看：第 1 页就绪立即返回占位总页数，后台逐页推送并原子落盘 manifest.json，cacheStatus 极速只读命中', async () => {
    const psContent = fs.readFileSync(path.join(__dirname, '../electron/ppt-export.ps1'), 'utf8');
    assert.match(psContent, /@@META /, 'ppt-export.ps1 应输出 @@META 元数据行');
    assert.match(psContent, /@@SLIDE /, 'ppt-export.ps1 应逐页输出 @@SLIDE 就绪行');

    const cacheDir = path.join(tmpRoot, 'cache-prog');
    const srcDir = path.join(tmpRoot, 'docs-prog');
    fs.mkdirSync(srcDir, { recursive: true });
    const pptFile = path.join(srcDir, 'progressive-5.pptx');
    const uncachedFile = path.join(srcDir, 'uncached.docx');
    fs.writeFileSync(pptFile, 'prog-5-slides');
    fs.writeFileSync(uncachedFile, 'uncached-docx');

    const svc = new Files(cacheDir);
    svc.authorize(srcDir, true);

    let finishRemaining;
    const gate = new Promise((r) => { finishRemaining = r; });
    svc._pptRunner = async (args, opts) => {
      const outDir = args[args.indexOf('-OutputDir') + 1];
      fs.mkdirSync(outDir, { recursive: true });
      opts.onOutput?.('@@META {"count":5,"width":1600,"height":900}\n');
      fs.writeFileSync(path.join(outDir, 'slide-0001.png'), SLIDE_PNG);
      opts.onOutput?.('@@SLIDE {"index":0,"file":"slide-0001.png"}\n');
      await gate;
      for (let i = 2; i <= 5; i++) {
        const fn = `slide-${String(i).padStart(4, '0')}.png`;
        fs.writeFileSync(path.join(outDir, fn), SLIDE_PNG);
        opts.onOutput?.(`@@SLIDE {"index":${i - 1},"file":"${fn}"}\n`);
      }
      fs.writeFileSync(path.join(outDir, 'texts.json'), '[[],[],[],[],[]]');
      fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ count: 5, width: 1600, height: 900 }));
      return 'ok';
    };

    const pushedPages = [];
    let gotManifestReady = false;
    // 后台等待完整完成，前台使用 progressive: true 首屏秒开
    const progPromise = svc.convert(pptFile, () => {}, {
      progressive: true,
      onPage: (ev) => {
        if (ev.manifestReady) gotManifestReady = true;
        else pushedPages.push(ev.index);
      },
    });
    const fullPromise = svc.convert(pptFile, () => {}, { progressive: false });

    const firstScreen = await progPromise;
    assert.equal(firstScreen.render, 'images');
    assert.equal(firstScreen.partial, true, '其余页尚未完成时 partial 为 true');
    assert.equal(firstScreen.images.length, 5, '首屏返回完整 5 页占位数组');
    assert.ok(firstScreen.images[0].path && fs.existsSync(firstScreen.images[0].path), '第 1 页文件真实可读');
    assert.equal(firstScreen.images[1].pending, true, '第 2 页标记为 pending 占位');

    // 全部导完前 cacheStatus 应为 false（防止半成品被误判为已完整缓存）
    const beforeDoneStatus = await svc.cacheStatus([pptFile, uncachedFile]);
    assert.equal(beforeDoneStatus[pptFile], false, '后台尚未全部导完前 cacheStatus 为 false');

    // 放行后台第 2~5 页
    finishRemaining();
    const fullRes = await fullPromise;
    assert.equal(fullRes.partial, false);
    assert.equal(fullRes.images.length, 5);
    assert.deepEqual(pushedPages, [0, 1, 2, 3, 4], '逐页按序触发 onPage 推送');
    assert.equal(gotManifestReady, true, '落盘 manifest.json 后发送最终就绪通知');

    // 完成后 cacheStatus 秒回 true，再次 convert 走原有缓存秒开
    const afterDoneStatus = await svc.cacheStatus([pptFile, uncachedFile]);
    assert.equal(afterDoneStatus[pptFile], true, '全部导完落盘后 cacheStatus 为 true');
    assert.equal(afterDoneStatus[uncachedFile], false, '未转码文件 cacheStatus 为 false');
    const cachedHit = await svc.convert(pptFile, () => {}, { progressive: true });
    assert.equal(cachedHit.cached, true, '二次打开 100% 兼容原有缓存秒开');
    assert.equal(cachedHit.images.length, 5);
  });

  // ── 3. gate.cjs 对 splitView 的 SHARED 投影、学生端白名单、比例裁剪与双侧笔迹授权校验 ──
  await check('4.1 gate.cjs 白名单与安全边界：SHARED 包含 splitView，学生开放工具时可切换分屏/调比例/在左右两侧落笔，锁定时拒绝且禁止伪造未公开 rightId', async () => {
    assert.ok(SHARED.includes('splitView'), 'SHARED 必须包含 splitView');

    const baseState = () => ({
      pgm: { materialId: 'doc-1', page: 0, slide: 0, fit: 'page', zoom: 1 },
      pgmMat: { id: 'doc-1', kind: 'slides', title: '课件一', pages: [{ w: 1600, h: 900 }, { w: 1600, h: 900 }], total: 2 },
      desk: [
        { id: 'board', mat: { id: 'board', kind: 'board', title: '黑板', pages: [{ w: 1600, h: 900 }], total: 1 }, view: { materialId: 'board', page: 0, slide: 0, fit: 'page', zoom: 1 }, rect: [0, 0, 1, 1], mode: 'max', z: 0, at: 1 },
        { id: 'doc-1', mat: { id: 'doc-1', kind: 'slides', title: '课件一', pages: [{ w: 1600, h: 900 }, { w: 1600, h: 900 }], total: 2 }, view: { materialId: 'doc-1', page: 0, slide: 0, fit: 'page', zoom: 1 }, rect: [0, 0, 1, 1], mode: 'max', z: 2, at: 2 },
        { id: 'doc-2', mat: { id: 'doc-2', kind: 'pdf', title: '课件二', pages: [{ w: 595, h: 842 }], total: 1 }, view: { materialId: 'doc-2', page: 0, slide: 0, fit: 'page', zoom: 1 }, rect: [0, 0, 1, 1], mode: 'max', z: 1, at: 1 },
      ],
      drawAuthor: 'student',
      studentTools: 'open',
      splitView: null,
      ink: {
        'doc-1#0': [{ id: 's1', author: 'teacher', layer: 'public', tool: 'pen', pts: [0.1, 0.1, 0.5, 0.2, 0.2, 0.5], size: 3, color: 'ink' }],
        'board#0': [{ id: 'b1', author: 'student', layer: 'public', tool: 'pen', pts: [0.2, 0.2, 0.5, 0.4, 0.4, 0.5], size: 3, color: 'student' }],
        'secret#0': [{ id: 'sec', author: 'teacher', layer: 'public', tool: 'pen', pts: [0.1, 0.1, 0.5, 0.2, 0.2, 0.5], size: 3, color: 'ink' }],
      },
    });

    // 学生开放工具时开启课件+黑板分屏，越界比例 0.95 被自动钳制到 0.75
    const s = baseState();
    const msgOpen = authorizeMessage('student', {
      t: 'shared',
      patch: { splitView: { kind: 'board', ratio: 0.95, rightId: 'board', rightView: { materialId: 'board', page: 0, slide: 0, fit: 'page', zoom: 1 }, activeSide: 'right' } },
    }, s);
    assert.ok(msgOpen && msgOpen.patch.splitView, '学生工具开放时允许操作 splitView');
    assert.equal(msgOpen.patch.splitView.ratio, 0.75, '分屏比例上限钳制为 0.75');
    applyMessage(s, msgOpen);

    // 投影包含 splitView 及右侧课件/黑板公开笔迹，不含未公开课件笔迹
    const proj = projection(s);
    assert.equal(proj.splitView.kind, 'board');
    assert.ok(proj.ink['doc-1#0'] && proj.ink['board#0'] && !proj.ink['secret#0']);

    // 分屏状态下学生窗口既能在左屏 doc-1#0 书写，也能在右屏 board#0 书写，但绝不能写未打开的 secret#0
    const strokeSample = { id: 'new-r', author: 'student', layer: 'public', tool: 'pen', pts: [0.3, 0.3, 0.5, 0.5, 0.5, 0.5], size: 3, color: 'student' };
    assert.ok(authorizeMessage('student', { t: 'stroke', key: 'doc-1#0', stroke: strokeSample }, s), '允许左屏当前页落笔');
    assert.ok(authorizeMessage('student', { t: 'stroke', key: 'board#0', stroke: strokeSample }, s), '允许分屏右屏当前页落笔');
    assert.equal(authorizeMessage('student', { t: 'stroke', key: 'secret#0', stroke: strokeSample }, s), null, '禁止向未展示页面写入笔迹');

    // 学生试图把未在桌面打开的 secret 注入 splitView.rightId → 被拦截
    const forged = authorizeMessage('student', {
      t: 'shared',
      patch: { splitView: { kind: 'dual', ratio: 0.5, rightId: 'secret', activeSide: 'right' } },
    }, s);
    assert.equal(forged, null, '禁止学生伪造未打开的 rightId');

    // 锁定学生工具后拒绝学生修改 splitView
    const lockedState = { ...s, studentTools: 'locked', drawAuthor: 'student' };
    assert.equal(authorizeMessage('student', { t: 'shared', patch: { splitView: null } }, lockedState), null, '锁定工具后拒绝学生退出或切换分屏');
  });

  // ── 4. 拉起真实离屏 Electron（quiet.cjs）执行前端 + 双窗同步全链路 E2E 验收 ──
  await check('1~4 全链路离屏 Electron 双窗（教师端 + 学生窗口）真实交互与同步验收', async () => {
    const electronBin = require('electron');
    const e2eOut = path.join(tmpRoot, 'e2e');
    fs.mkdirSync(e2eOut, { recursive: true });
    const res = spawnSync(electronBin, [path.join(__dirname, 'quiet.cjs'), __filename], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, CS_E2E_CHILD: '1', CS_V190_OUT: e2eOut },
      encoding: 'utf8',
      timeout: 180000,
    });
    const combined = (res.stdout || '') + '\n' + (res.stderr || '');
    if (res.status !== 0 || !combined.includes('E2E_ALL_OK')) {
      throw new Error(`Electron E2E 子进程失败 (exit=${res.status}):\n${combined}`);
    }
    for (const line of (res.stdout || '').split(/\r?\n/)) {
      if (line.startsWith('E2E_PASS')) console.log('  ' + line);
    }
  });

  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* 忽略临时目录清理占用 */ }
  console.log(`\nALL PASS (${passed}/${passed}) v190-doc-split-recent`);
})().catch((err) => {
  console.error('FAIL v190-doc-split-recent:', err);
  process.exit(1);
});
