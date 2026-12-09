'use strict';
/**
 * 玲珑课堂 1.9.0 综合联调 + 真实复杂历史存档升级 + 二次冷启动恢复验收脚本
 * （全离屏无头运行，不碰真实键鼠、不联网扣费、绝不修改源存档目录）
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

// ── 子进程模式：带着 1.9.0 新状态存盘退出后的第二次冷启动恢复验证 ──
if (process.env.CS_V190_BOOT2 === '1') {
  process.env.CS_TEST = '1';
  const electron = require('electron');
  const { app } = electron;
  const bootErrors = [];
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (_ev, d) => { if (d?.level >= 3) bootErrors.push(d.message); });
    wc.on('render-process-gone', (_ev, d) => bootErrors.push('renderer-gone:' + d.reason));
  });
  require('../electron/main.cjs');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 25000, what = '') => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try { const v = await fn(); if (v) return v; } catch { /* wait */ }
      await sleep(120);
    }
    throw new Error('Boot2 timeout: ' + what);
  };
  (async () => {
    const api = await until(() => globalThis.classroomStudioTest, 25000, 'api');
    const teacher = api.windows.get('teacher');
    const student = api.windows.get('student');
    const dock = api.windows.get('dock');
    const left = Math.min(...electron.screen.getAllDisplays().map((d) => d.bounds.x)) - 4200;
    teacher.setBounds({ x: left, y: 40, width: 1440, height: 900 });
    student.setBounds({ x: left, y: 980, width: 1280, height: 720 });
    teacher.showInactive();
    student.showInactive();
    if (dock) dock.showInactive();
    await until(() => teacher.webContents.executeJavaScript('!!window.__studioQA'), 25000, 'teacher QA');
    await until(() => student.webContents.executeJavaScript('!!window.__studioQA'), 25000, 'student QA');
    const check = await teacher.webContents.executeJavaScript(`(async () => {
      const Q = window.__studioQA;
      const s = Q.useStore.getState();
      const recover = document.querySelector('.recover-box, [data-qa="teacher-recover"]');
      const boardStrokes = s.ink['board#0'] || [];
      const hasTangentCircle = boardStrokes.some((x) => x.id === 'v190-circle-tangent' && x.circleMode === 'tangent' && x.showCenter === true && Array.isArray(x.arc));
      const hasCyanPen = boardStrokes.some((x) => x.id === 'v190-pen-cyan' && x.color === 'cyan');
      const hasCyclotron = boardStrokes.some((x) => x.id === 'v190-obj-cyclotron' && x.obj && x.obj.kind === 'diag-cyclotron');
      const settings = await Q.host.call('settings').catch(() => null);
      return {
        hasRecoverCrash: !!recover,
        title: document.title,
        studentCount: s.students.length,
        hasSplit: !!(s.splitView && s.splitView.kind === 'board'),
        hasTangentCircle,
        hasCyanPen,
        hasCyclotron,
        settings,
      };
    })()`);
    assert.equal(check.hasRecoverCrash, false, '二次冷启动绝不能触发崩溃恢复页');
    assert.match(check.title, /玲珑课堂/, '标题正常');
    assert.equal(check.hasSplit, true, '左右分屏状态跨重启完整恢复');
    assert.equal(check.hasTangentCircle, true, '切点找圆+圆心+圆弧笔迹跨重启完整恢复');
    assert.equal(check.hasCyanPen, true, '10 色新增湖青笔迹跨重启完整恢复');
    assert.equal(check.hasCyclotron, true, '12 种立体物理原理图（回旋加速器）跨重启完整恢复');
    assert.equal(check.settings?.analysisVisionModel, 'v190-test-vision', '独立录像看图模型配置跨重启保留');
    assert.equal(check.settings?.analysisTextModel, 'v190-test-summary', '独立精析总结模型配置跨重启保留');
    assert.equal(bootErrors.length, 0, '二次冷启动零严重控制台报错: ' + bootErrors.join('; '));
    console.log('V190_BOOT2_OK', JSON.stringify({ students: check.studentCount }));
    app.exit(0);
  })().catch((err) => {
    console.error('V190_BOOT2_FAIL', err);
    app.exit(1);
  });
  return;
}

// ── 主验收流程：老存档升级 + A/B/C 三路合流联调 + 截实机图 + 落盘二次冷启动 ──
const out = path.join(process.env.CS_TEST_OUT || path.join(__dirname, '../.out'), 'v190-upgrade-' + Date.now());
const DATA = path.join(out, 'data');
fs.mkdirSync(path.join(DATA, 'study'), { recursive: true });
const shotDir = process.env.CS_V190_SHOTS || path.join(out, 'shots');
fs.mkdirSync(shotDir, { recursive: true });

const realSrc = process.env.CS_REAL_ARCHIVE_SRC || '';
let usedRealArchive = false;
if (realSrc && fs.existsSync(path.join(realSrc, 'workspace.json'))) {
  // 只读拷贝业务存档文件（绝不拷贝 ai.json / account.json 凭据，绝不触碰原目录）
  fs.copyFileSync(path.join(realSrc, 'workspace.json'), path.join(DATA, 'workspace.json'));
  if (fs.existsSync(path.join(realSrc, 'deliver-sent.json'))) {
    fs.copyFileSync(path.join(realSrc, 'deliver-sent.json'), path.join(DATA, 'deliver-sent.json'));
  }
  if (fs.existsSync(path.join(realSrc, 'study', 'study.json'))) {
    fs.copyFileSync(path.join(realSrc, 'study', 'study.json'), path.join(DATA, 'study', 'study.json'));
  }
  usedRealArchive = true;
}

process.env.CS_TEST = '1';
process.env.CS_DATA_DIR = DATA;
process.env.CS_SYNTHETIC_RECORD = '1';
process.env.CS_SHORT_DROP = '0';

const electron = require('electron');
const { app } = electron;
const errors = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (_ev, d) => { if (d?.level >= 3) errors.push(d.message); });
  wc.on('render-process-gone', (_ev, d) => errors.push('renderer-gone:' + d.reason));
});
require('../electron/main.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 25000, what = '') => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const v = await fn(); if (v) return v; } catch { /* wait */ }
    await sleep(120);
  }
  throw new Error('Timeout: ' + what);
};
const runIn = (win) => async (code) => {
  const r = await win.webContents.executeJavaScript(`(async () => { const Q = window.__studioQA; ${code} })()`);
  return r;
};

const timer = setTimeout(() => { console.error('GLOBAL TIMEOUT v190-upgrade'); app.exit(1); }, 120000);

(async () => {
  const api = await until(() => globalThis.classroomStudioTest, 25000, 'api');
  const teacher = api.windows.get('teacher');
  const student = api.windows.get('student');
  const left = Math.min(...electron.screen.getAllDisplays().map((d) => d.bounds.x)) - 4200;
  teacher.setBounds({ x: left, y: 40, width: 1440, height: 900 });
  student.setBounds({ x: left, y: 980, width: 1280, height: 720 });
  teacher.showInactive();
  student.showInactive();
  await api.dock.ensure();
  const dock = api.windows.get('dock');
  if (dock) { dock.setPosition(left, 980); dock.showInactive(); }

  const T = runIn(teacher);
  const S = runIn(student);
  const D = runIn(dock);

  await until(() => teacher.webContents.executeJavaScript('!!window.__studioQA'), 25000, 'teacher QA');
  await until(() => student.webContents.executeJavaScript('!!window.__studioQA'), 25000, 'student QA');
  await until(() => dock.webContents.executeJavaScript('!!window.__studioQA'), 25000, 'dock QA');
  await until(() => T(`return Q.useStudy.getState().loaded`), 20000, 'study loaded');

  // 关掉登录引导，验证老存档 100% 正常打开无黑屏
  await T(`Q.account.useAccount.setState({ checked: true, panel: null }); return true`);
  const boot1 = await T(`
    const s = Q.useStore.getState();
    const recover = document.querySelector('.recover-box, [data-qa="teacher-recover"]');
    return {
      hasRecoverCrash: !!recover,
      title: document.title,
      students: s.students.length,
      inkPages: Object.keys(s.ink || {}).length,
    };
  `);
  assert.equal(boot1.hasRecoverCrash, false, '老存档首次升 1.9.0 绝不触发崩溃恢复页');
  assert.match(boot1.title, /玲珑课堂/, '窗口标题正确');
  console.log('PASS [1] 1.8.0→1.9.0 首次启动零报错', JSON.stringify({ usedRealArchive, students: boot1.students, inkPages: boot1.inkPages }));

  // 截图 1：1.9.0 更新导览卡实机渲染图
  await T(`Q.experience.openWhatsNew(); Q.useStore.getState().set({ aiOpen: false }); return true`);
  await until(() => T(`return !!document.querySelector('[data-qa="whats-new"]')`), 6000, '1.9.0 更新卡弹出');
  await sleep(250);
  const imgWn = await teacher.webContents.capturePage();
  fs.writeFileSync(path.join(shotDir, '1.9.0-更新导览卡实机图.png'), imgWn.toPNG());
  await T(`document.querySelector('[data-qa="wn-ok"]')?.click(); return true`);
  await until(() => T(`return !document.querySelector('[data-qa="whats-new"]')`), 4000, '关闭更新卡');

  // 验证 2：A + B + C 三路合体交叉操作
  // (a) 写入 1.9.0 新笔迹与 12 种立体物理原理图（回旋加速器）
  await T(`
    const st = Q.useStore.getState();
    st.addStroke('board#0', {
      id: 'v190-circle-tangent', tool: 'ellipse', color: 'blue', size: 3,
      pts: [0.18, 0.14, 0.5, 0.44, 0.40, 0.5], author: 'teacher',
      circleMode: 'tangent', showCenter: true, arc: [15, 135],
    });
    st.addStroke('board#0', {
      id: 'v190-pen-cyan', tool: 'pen', color: 'cyan', size: 3.5,
      pts: [0.12, 0.48, 0.5, 0.25, 0.52, 0.5, 0.38, 0.46, 0.5], author: 'teacher',
    });
    st.addStroke('board#0', {
      id: 'v190-obj-cyclotron', tool: 'obj', color: 'ink', size: 2.5,
      pts: [0.50, 0.12, 0.5, 0.90, 0.42, 0.5], author: 'teacher',
      obj: { kind: 'diag-cyclotron', x: 0.70, y: 0.27, w: 0.40, h: 0.30, rot: 0, props: { turns: 4, labels: true } },
    });
    return true;
  `);

  // (b) 切一个合成课件上屏并开启「课件 + 黑板」左右分屏，测试 Alt+B 在分屏下直接切左右聚焦侧而不退分屏
  await T(`
    const st = Q.useStore.getState();
    const docMat = {
      id: 'v190-split-demo-doc', kind: 'pdf', title: '高二物理·带电粒子磁场专题.pdf', total: 2,
      pages: [{ w: 1200, h: 900 }, { w: 1200, h: 900 }],
    };
    st.showNow(docMat);
    st.openSplit('board', 'board');
    // 把右侧黑板翻到第 1 页（索引 0），方便在实机验收图里一并校验 1.9.0 新增立体器材与切点圆弧渲染
    const svNow = Q.useStore.getState().splitView;
    if (svNow && svNow.rightView) {
      Q.useStore.getState().setShared({ splitView: { ...svNow, rightView: { ...svNow.rightView, page: 0 } } });
    }
    return true;
  `);
  await until(() => S(`return !!Q.useStore.getState().splitView && Q.useStore.getState().splitView.kind === 'board'`), 8000, '学生端同步左右分屏');
  await sleep(250);

  // 在学生窗按 Alt+B：课件+黑板分屏下应直接切到右侧黑板聚焦，不退出分屏
  await S(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', altKey: true, bubbles: true })); return true`);
  await until(() => T(`const sv = Q.useStore.getState().splitView; return sv && sv.kind === 'board' && sv.activeSide === 'right'`), 6000, 'Alt+B 切聚焦到右侧黑板');

  // 确认教师浮层也感知到了右侧黑板激活状态（按钮变成「回课件」）
  const dockSwapText = await until(() => D(`const b = document.querySelector('[data-qa="dock-swap"]'); return b ? b.innerText.trim() : null`), 6000, '浮层互切按钮');
  assert.match(dockSwapText, /回课件/, '分屏右侧黑板聚焦时，浮层互切按钮应显示回课件，实际: ' + dockSwapText);

  // 截图 2：学生窗口「左右分屏（左侧课件 + 右侧含回旋加速器立体图与切点圆弧黑板）」实机渲染图
  await sleep(300);
  const imgSplit = await student.webContents.capturePage();
  fs.writeFileSync(path.join(shotDir, '1.9.0-左右分屏与物理器材实机图.png'), imgSplit.toPNG());

  // (c) 保存独立录像分析模型配置（只写本地设置，绝不触发网络）
  await T(`await Q.host.call('setSettings', { analysisVisionModel: 'v190-test-vision', analysisTextModel: 'v190-test-summary' }); return true`);

  // (d) 打开「发家长」抽屉核验零报错
  await T(`
    const btn = document.querySelector('[data-qa="top-deliver-btn"]');
    if (!btn) throw new Error('找不到顶栏发家长按钮');
    btn.click();
    return true;
  `);
  await until(() => T(`return !!document.querySelector('[data-qa="deliver-drawer"]')`), 8000, '打开课后发家长抽屉');
  await T(`const x = document.querySelector('[data-qa="deliver-drawer"] .dlv-x, [data-qa="deliver-drawer"] button[aria-label="关闭"]'); if (x) x.click(); return true`);
  console.log('PASS [2] A/B/C 三路交叉联调（分屏×Alt+B×浮层×切点圆弧×立体器材×独立模型×发家长）全部通过');

  // 落盘并启动独立子进程验证二次冷启动恢复
  await T(`await Q.flushStore(); return true`);
  await api.saving();
  clearTimeout(timer);

  const DATA2 = out + '-boot2';
  fs.mkdirSync(path.join(DATA2, 'study'), { recursive: true });
  for (const f of ['workspace.json', 'deliver-sent.json', 'ai.json', 'analysis-models.json']) {
    if (fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(DATA, f), path.join(DATA2, f));
  }
  if (fs.existsSync(path.join(DATA, 'study', 'study.json'))) {
    fs.copyFileSync(path.join(DATA, 'study', 'study.json'), path.join(DATA2, 'study', 'study.json'));
  }
  for (const w of electron.BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.destroy();
  }

  const second = spawnSync(process.execPath, [path.join(__dirname, 'quiet.cjs'), __filename], {
    env: { ...process.env, CS_V190_BOOT2: '1', CS_DATA_DIR: DATA2 },
    encoding: 'utf8',
    timeout: 60000,
  });
  const secondOut = (second.stdout || '') + '\n' + (second.stderr || '');
  assert.equal(second.status, 0, '二次冷启动失败:\n' + secondOut);
  assert.match(secondOut, /V190_BOOT2_OK/, '二次冷启动未输出 OK:\n' + secondOut);
  assert.equal(errors.length, 0, '全程零严重控制台报错: ' + errors.join('; '));
  console.log('PASS [3] 二次冷启动恢复全绿（分屏/立体器材/切点圆弧/湖青笔迹/独立模型全部保留）');

  // 清理拷贝出的临时存档副本（保留 shotDir 截图）
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(DATA2, { recursive: true, force: true }); } catch { /* ignore */ }
  console.log('ALL PASS v190-upgrade-coldstart');
  app.exit(0);
})().catch((err) => {
  console.error('FAIL v190-upgrade-coldstart:', err);
  app.exit(1);
});
