// 1.9.0 画笔 / 物理示意图验收：
//  · 纯逻辑：10 色 + 自定义取色、E/B 往返与笔尾橡皮、课件↔黑板互切目标、画圆三模式与圆弧、文字命中收紧、gate 白名单
//  · 渲染：用记录变换的假 Canvas2D 画全部 12 张「原理与仪器」和去圈 / 带圈磁场，检查零报错、参数全是有限数、
//    图形不超出器材外框（绘图库缩略图不裁切）
//  · 源码：DBL_TOOLS、浮层弹层选择器、Alt+B、切换栏避让
// 用法：node test/v190-ink-physics.cjs（先用 rolldown 把 TS 打成临时 .mjs 再导入，不需要 tsx）
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const abs = (p) => path.join(ROOT, p).replace(/\\/g, '/');

let n = 0;
const results = [];
async function ok(name, fn) { await fn(); n++; results.push(name); console.log('ok ' + name); }

async function load() {
  const { rolldown } = await import('rolldown');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v190-')), entry = path.join(dir, 'entry.ts'), out = path.join(dir, 'bundle.mjs');
  fs.writeFileSync(entry, [
    `export * as palette from '${abs('src/lib/palette.ts')}';`,
    `export * as keys from '${abs('src/ui/toolKeys.ts')}';`,
    `export * as desk from '${abs('src/lib/desk.ts')}';`,
    `export * as circle from '${abs('src/ink/circle.ts')}';`,
    `export * as draw from '${abs('src/ink/draw.ts')}';`,
    `export * as geometry from '${abs('src/ink/geometry.ts')}';`,
    `export * as model from '${abs('src/physics/model.ts')}';`,
    `export * as catalog from '${abs('src/physics/catalog.ts')}';`,
    `export * as drawObj from '${abs('src/physics/drawObj.ts')}';`,
    `export * as diag from '${abs('src/physics/drawPhysDiag.ts')}';`,
  ].join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'node', logLevel: 'silent', cwd: ROOT });
  // draw.ts 里有动态 import（KaTeX 等），打成单文件
  await bundle.write({ file: out, format: 'esm', codeSplitting: false });
  await bundle.close?.();
  const mod = await import(pathToFileURL(out).href);
  return { mod, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

// ── 假 Canvas2D：记录每个绘图命令、检查数字参数有限，并跟踪变换矩阵求出实际画到的范围 ──
(globalThis).Path2D ??= class {
  constructor() {
    return new Proxy(this, { get: (t, p) => p in t ? Reflect.get(t, p) : (...args) => { for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `Path2D.${String(p)} received ${a}`); } });
  }
};
function canvas(trackText = false) {
  const ops = [], box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let m = [1, 0, 0, 1, 0, 0]; const stack = [];
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const pt = (x, y) => { const X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5]; box.x0 = Math.min(box.x0, X); box.x1 = Math.max(box.x1, X); box.y0 = Math.min(box.y0, Y); box.y1 = Math.max(box.y1, Y); };
  const oval = (x, y, rx, ry) => { pt(x - rx, y - ry); pt(x + rx, y - ry); pt(x + rx, y + ry); pt(x - rx, y + ry); };
  const grad = () => ({ addColorStop: (at, c) => { assert.ok(Number.isFinite(at) && at >= 0 && at <= 1, 'colorStop ' + at); assert.equal(typeof c, 'string'); } });
  const target = {
    globalAlpha: 1, lineWidth: 1, font: '10px sans-serif',
    measureText: (s) => ({ width: String(s).length * .01 }),
    save: () => stack.push(m.slice()), restore: () => { m = stack.pop() ?? m; },
    translate: (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); }, scale: (x, y) => { m = mul(m, [x, 0, 0, y, 0, 0]); },
    rotate: (a) => { const c = Math.cos(a), s = Math.sin(a); m = mul(m, [c, s, -s, c, 0, 0]); },
    setTransform: (...a) => { m = a.length >= 6 ? a.slice(0, 6) : [1, 0, 0, 1, 0, 0]; }, getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    createLinearGradient: grad, createRadialGradient: grad,
  };
  const record = { moveTo: pt, lineTo: pt, quadraticCurveTo: (a, b, x, y) => { pt(a, b); pt(x, y); }, bezierCurveTo: (a, b, c, d, x, y) => { pt(a, b); pt(c, d); pt(x, y); },
    arc: (x, y, r) => oval(x, y, r, r), ellipse: (x, y, rx, ry) => oval(x, y, rx, ry), rect: (x, y, w, h) => { pt(x, y); pt(x + w, y + h); }, roundRect: (x, y, w, h) => { pt(x, y); pt(x + w, y + h); },
    fillRect: (x, y, w, h) => { pt(x, y); pt(x + w, y + h); }, strokeRect: (x, y, w, h) => { pt(x, y); pt(x + w, y + h); }, fillText: trackText ? (s, x, y) => {
      // 估算字的范围：汉字 1em、西文 0.58em，按 textAlign 摆
      const px = Number(/([\d.]+)px/.exec(target.font)?.[1] ?? 10), w = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 1 : .58), 0) * px;
      const al = target.textAlign ?? 'start', left = al === 'center' ? -w / 2 : al === 'right' || al === 'end' ? -w : 0;
      pt(x + left, y - px * .6); pt(x + left + w, y + px * .6);
    } : () => {} };
  const ctx = new Proxy(target, {
    get(t, p) {
      return (...args) => {
        for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${String(p)} received ${a}`);
        ops.push({ name: String(p), args });
        if (p in record) record[p](...args);
        if (p in t && typeof t[p] === 'function') return t[p](...args);
      };
    },
    set(t, p, v) { if (p === 'globalAlpha' || p === 'lineWidth') assert.ok(Number.isFinite(v), `${String(p)} = ${v}`); Reflect.set(t, p, v); return true; },
  });
  // 读属性（globalAlpha 之类）要走真值：Proxy 的 get 只对方法生效
  const real = new Proxy(ctx, { get(t, p) { const v = Reflect.get(target, p); return typeof v === 'function' || !(p in target) ? Reflect.get(t, p) : v; }, set(t, p, v) { return Reflect.set(t, p, v); } });
  return { ctx: real, ops, box };
}
const COLORS = { ink: '#1b1d22', red: '#e0352b', blue: '#1f5fd1', green: '#178a4c', orange: '#e07a12', violet: '#7a3fd1' };
const dctx = (c, scale = 1000, dark = false) => ({ ctx: c.ctx, scale, dark, color: (name) => COLORS[name] ?? '#123456' });

(async () => {
  const { mod, cleanup } = await load();
  const { palette, keys, desk, circle, draw, geometry, model, catalog, drawObj, diag } = mod;
  try {
    await ok('笔色扩到 10 种：老课件的 6 个 id 原位不变，新增湖青 / 亮黄 / 玫粉 / 灰，浅深两套都是合法色', () => {
      assert.equal(palette.PEN_COLORS.length, 10);
      assert.deepEqual(palette.PEN_COLORS.map((c) => c.id), ['ink', 'red', 'blue', 'green', 'orange', 'violet', 'cyan', 'yellow', 'pink', 'gray']);
      for (const c of palette.PEN_COLORS) { assert.match(c.light, /^#[0-9a-f]{6}$/); assert.match(c.dark, /^#[0-9a-f]{6}$/); }
      assert.equal(new Set(palette.PEN_COLORS.map((c) => c.light)).size, 10);
      assert.equal(palette.resolveColor('cyan', 'chalk', false), '#5fdcff');
      assert.equal(palette.resolveColor('yellow', 'white', false), '#c48a00');
      assert.equal(palette.resolveColor('#12abef', 'chalk', false), '#12abef', '自定义色原样输出');
    });

    await ok('自定义取色：#hex 规范化、最近 4 个去重置顶、本机 localStorage 记忆、坏数据不崩', () => {
      assert.equal(palette.normalizeHex('#ABC'), '#aabbcc'); assert.equal(palette.normalizeHex('12ab9F'), '#12ab9f');
      for (const bad of ['', '#12', 'red', '#ggg000', '#1234567']) assert.equal(palette.normalizeHex(bad), null, bad);
      let list = [];
      for (const h of ['#111111', '#222222', '#333333', '#444444', '#555555']) list = palette.pushRecentColor(list, h);
      assert.deepEqual(list, ['#555555', '#444444', '#333333', '#222222']);
      assert.deepEqual(palette.pushRecentColor(list, '#333'), ['#333333', '#555555', '#444444', '#222222']);
      assert.deepEqual(palette.pushRecentColor(list, 'nope'), list);
      const store = new Map();
      globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
      assert.equal(palette.CUSTOM_COLOR_KEY, 'cs.ink.customColors');
      palette.rememberCustomColor('#0A0B0C'); palette.rememberCustomColor('#abc');
      assert.deepEqual(palette.loadCustomColors(), ['#aabbcc', '#0a0b0c']);
      store.set(palette.CUSTOM_COLOR_KEY, '{oops'); assert.deepEqual(palette.loadCustomColors(), []);
      store.set(palette.CUSTOM_COLOR_KEY, JSON.stringify(['#fff', 3, 'nope', '#000000', '#111', '#222', '#333'])); assert.deepEqual(palette.loadCustomColors(), ['#ffffff', '#000000', '#111111', '#222222']);
      delete globalThis.localStorage;
    });

    await ok('E 键往返：笔 → 橡皮 → 回到上次的绘图工具（默认钢笔），B 一键回笔', () => {
      const t = keys.toggleToolForKey;
      assert.equal(t('e', 'pen', 'pen'), 'eraser'); assert.equal(t('E', 'eraser', 'highlighter'), 'highlighter');
      assert.equal(t('e', 'eraser', null), 'pen'); assert.equal(t('e', 'eraser', 'select'), 'pen', '选择工具不算绘图工具');
      assert.equal(t('e', 'select', 'marker'), 'eraser');
      assert.equal(t('b', 'eraser', 'ellipse'), 'ellipse'); assert.equal(t('B', 'select', undefined), 'pen');
      assert.equal(t('v', 'pen', 'pen'), null);
      assert.ok(keys.isDrawTool('text') && keys.isDrawTool('ellipse') && !keys.isDrawTool('eraser') && !keys.isDrawTool('lasso'));
    });

    await ok('硬件笔尾橡皮：button 5 或 buttons 第 32 位都算，普通笔尖 / 鼠标不算', () => {
      assert.ok(keys.isPenEraser({ button: 5, buttons: 0 })); assert.ok(keys.isPenEraser({ button: -1, buttons: 32 })); assert.ok(keys.isPenEraser({ button: 0, buttons: 33 }));
      assert.ok(!keys.isPenEraser({ button: 0, buttons: 1 })); assert.ok(!keys.isPenEraser({ button: 2, buttons: 2 }));
    });

    await ok('课件 ↔ 黑板互切目标：黑板去最近的课件；课件回最近用过的黑板（长黑板也算），没有课件时不动', () => {
      const mat = (id, kind) => ({ id, kind, title: id });
      const w = (id, kind, at) => ({ id, mat: mat(id, kind), view: { materialId: id, page: 1 }, rect: [0, 0, 1, 1], mode: 'max', z: at, at });
      const list = [w('board', 'board', 0), w('pdf:a', 'pdf', 5), w('ppt:b', 'pptx', 9), w('long:1', 'board', 7)];
      assert.deepEqual(desk.swapTarget(list, mat('board', 'board')), { id: 'ppt:b', to: 'doc' });
      assert.deepEqual(desk.swapTarget(list, mat('ppt:b', 'pptx')), { id: 'long:1', to: 'board' });
      assert.deepEqual(desk.swapTarget(list, mat('long:1', 'board')), { id: 'ppt:b', to: 'doc' });
      assert.equal(desk.swapTarget([w('board', 'board', 0)], mat('board', 'board')), null);
      assert.deepEqual(desk.swapTarget([], mat('pdf:x', 'pdf')), { id: 'board', to: 'board' });
      assert.equal(desk.latestDoc(list, 'ppt:b').id, 'pdf:a');
    });

    await ok('画圆三模式：圆心定圆 / 切点找圆都只存外接矩形，圆弧角清理', () => {
      const c1 = circle.circleFrom('center', { x: .5, y: .4 }, { x: .53, y: .44 });
      assert.equal(c1.cx, .5); assert.equal(c1.cy, .4); assert.ok(Math.abs(c1.r - .05) < 1e-12);
      const c2 = circle.circleFrom('tangent', { x: .2, y: .2 }, { x: .2, y: .3 });
      assert.equal(c2.cx, .2); assert.equal(c2.cy, .3); assert.ok(Math.abs(c2.r - .1) < 1e-12, '切点到圆心就是半径');
      assert.deepEqual(circle.circlePts({ cx: .5, cy: .5, r: .1 }).map((v) => Math.round(v * 1e9) / 1e9), [.4, .4, .5, .6, .6, .5]);
      assert.ok(['box', 'center', 'tangent'].every(circle.isCircleMode) && !circle.isCircleMode('free'));
      assert.deepEqual(circle.cleanArc(0, 90), [0, 90]); assert.equal(circle.cleanArc(0, 360), undefined); assert.equal(circle.cleanArc(10, NaN), undefined); assert.equal(circle.cleanArc(5, 5), undefined);
      const p = circle.arcPoint(0, 0, 1, 1, 90); assert.ok(Math.abs(p.x) < 1e-12 && Math.abs(p.y + 1) < 1e-12, '课本 90° 在正上方');
      const s = { id: 'c', tool: 'ellipse', color: 'ink', size: 3, author: 'teacher', layer: 'public', pts: [.4, .4, .5, .6, .6, .5] };
      assert.ok(circle.isRoundCircle(s)); assert.ok(!circle.isRoundCircle({ ...s, pts: [.4, .4, .5, .7, .6, .5] }));
      // 拖动辅助线：只在 live 层画，不能抛错
      const c = canvas(); circle.drawCircleGuide(c.ctx, 'tangent', { x: .2, y: .2 }, { x: .3, y: .25 }, .001, '#3dd9eb'); circle.drawCircleGuide(c.ctx, 'center', { x: .2, y: .2 }, { x: .3, y: .25 }, .001, '#3dd9eb');
      assert.ok(c.ops.filter((o) => o.name === 'stroke').length >= 3);
    });

    await ok('圆弧与圆心标记：只画起止角那段、圆心 O 和两条半径虚线；转圆只挪圆心、圆弧跟着转', () => {
      const base = { id: 'c', tool: 'ellipse', color: 'ink', size: 3, author: 'teacher', layer: 'public', pts: [.4, .4, .5, .6, .6, .5] };
      const c = canvas(); draw.draw(dctx(c), { ...base, arc: [0, 90], showCenter: true });
      const el = c.ops.find((o) => o.name === 'ellipse');
      assert.ok(Math.abs(el.args[5]) < 1e-12 && Math.abs(el.args[6] + Math.PI / 2) < 1e-9 && el.args[7] === true, '课本 0°→90° = 画布 0→−π/2 逆时针');
      assert.ok(c.ops.some((o) => o.name === 'setLineDash'), '半径虚线');
      assert.ok(c.ops.some((o) => o.name === 'fillText' || o.name === 'fill'), '圆心 O');
      const plain = canvas(); draw.draw(dctx(plain), base);
      const e2 = plain.ops.find((o) => o.name === 'ellipse'); assert.ok(Math.abs(e2.args[6] - Math.PI * 2) < 1e-12, '旧圆照常画整圆');
      const r = geometry.rotateStroke({ ...base, arc: [0, 90], showCenter: true }, { x: .5, y: .5 }, Math.PI / 2);
      assert.deepEqual(r.pts.map((v) => Math.round(v * 1e9) / 1e9), [.4, .4, .5, .6, .6, .5]); assert.deepEqual(r.arc, [-90, 0]); assert.equal(r.tool, 'ellipse');
    });

    await ok('文字命中只外扩约 3px（0.003 页宽），橡皮半径更大时照旧按橡皮算', () => {
      assert.equal(draw.TEXT_HIT_PAD, .003);
      const t = { id: 't', tool: 'text', color: 'ink', size: 3, author: 'teacher', layer: 'public', pts: [.3, .3, .5], text: 'hello' };
      const b = geometry.strokeBounds(t);
      assert.ok(draw.hit(t, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0), '点在字上');
      assert.ok(!draw.hit(t, b.x1 + .01, (b.y0 + b.y1) / 2, 0), '旁边 0.01 页宽不再算点到旧字');
      assert.ok(draw.hit(t, b.x1 + .002, (b.y0 + b.y1) / 2, 0), '贴边 0.002 仍然算');
      assert.ok(draw.hit(t, b.x1 + .01, (b.y0 + b.y1) / 2, .014), '橡皮半径保留容错');
    });

    await ok('gate 白名单：学生端 inkOptions 只认 circleMode 三个值和布尔 circleCenterMark', () => {
      const gate = require('../electron/gate.cjs');
      const state = { studentTools: 'open', drawAuthor: 'student', inkOptions: { eraserMode: 'segment', eraserSize: 'm', circleMode: 'center', circleCenterMark: true } };
      const good = gate.authorizeMessage('student', { t: 'shared', patch: { inkOptions: { circleMode: 'tangent', circleCenterMark: false } } }, state);
      assert.equal(good.patch.inkOptions.circleMode, 'tangent'); assert.equal(good.patch.inkOptions.circleCenterMark, false);
      const bad = gate.authorizeMessage('student', { t: 'shared', patch: { inkOptions: { circleMode: '<script>', circleCenterMark: 'yes' } } }, state);
      assert.equal(bad.patch.inkOptions.circleMode, 'center', '非法值回到原设置'); assert.equal(bad.patch.inkOptions.circleCenterMark, true);
      const fresh = gate.authorizeMessage('student', { t: 'shared', patch: { inkOptions: { circleMode: 42 } } }, { studentTools: 'open', inkOptions: {} });
      assert.equal(fresh.patch.inkOptions.circleMode, 'box'); assert.equal(fresh.patch.inkOptions.circleCenterMark, false);
    });

    const DIAG = ['diag-oscilloscope', 'diag-dc-motor', 'diag-galvanometer-3d', 'diag-velocity-selector', 'diag-mass-spectrometer', 'diag-cyclotron', 'diag-mhd', 'diag-hall', 'diag-photoelectric', 'diag-energy-levels', 'diag-ac-generator', 'diag-flowmeter'];

    await ok('目录：12 种器材都在「原理与仪器」分组、物理库、等比缩放，宽高比和模型一致；OBJECTS 与 OBJ_KINDS 一一对应', () => {
      assert.equal(catalog.OBJECTS.length, model.OBJ_KINDS.length); assert.equal(new Set(catalog.OBJECTS.map((o) => o.kind)).size, model.OBJ_KINDS.length);
      const g = catalog.OBJECT_GROUPS.find((x) => x.id === 'apparatus'); assert.deepEqual(g, { id: 'apparatus', name: '原理与仪器', lib: 'physics' });
      assert.deepEqual(catalog.OBJECTS.filter((o) => o.group === 'apparatus').map((o) => o.kind), DIAG);
      for (const kind of DIAG) {
        assert.ok(catalog.isObjKind(kind)); assert.equal(catalog.libOfKind(kind), 'physics');
        const o = catalog.createObject(kind, .5, .4), [mw, mh] = diag.DIAG_SIZE[kind];
        assert.ok(catalog.keepsAspect(o), kind + ' 等比'); assert.ok(Math.abs(o.h / o.w - mh / mw) < 1e-9, kind + ' 比例');
        assert.equal(o.props.labels, true);
        for (const f of catalog.OBJECT_CATALOG[kind].fields) assert.ok(f.key in o.props, `${kind}.${f.key} 有默认值`);
      }
      assert.ok(!catalog.keepsAspect(catalog.createObject('block', 0, 0)), '普通器材仍可自由拉伸');
    });

    await ok('磁场：新增布尔 circle 默认 false；旧课件没有这个属性也按无圈画，勾选后恢复带圈', () => {
      for (const kind of ['field-b-in', 'field-b-out']) {
        const o = catalog.createObject(kind, .5, .4); assert.equal(o.props.circle, false);
        assert.ok(catalog.OBJECT_CATALOG[kind].fields.some((f) => f.key === 'circle' && f.type === 'boolean'));
        const count = (props) => { const c = canvas(); drawObj.drawObj(dctx(c), { ...o, props }); return { arcs: c.ops.filter((x) => x.name === 'arc').length, strokes: c.ops.filter((x) => x.name === 'stroke').length, fills: c.ops.filter((x) => x.name === 'fill').length }; };
        const legacy = { B: .5, spacing: .035 }, plain = count(legacy), ringed = count({ ...legacy, circle: true }), cells = Math.floor(o.w / .035) * Math.floor(o.h / .035);
        assert.deepEqual(count({ ...legacy, circle: false }), plain, '缺省与 false 相同');
        if (kind === 'field-b-in') { assert.equal(plain.arcs, 0, '× 不带圈'); assert.equal(plain.strokes, cells * 2); assert.equal(ringed.arcs, cells); }
        else { assert.equal(plain.arcs, cells); assert.equal(plain.fills, cells); assert.equal(plain.strokes, 0, '· 是实心点、没有圈'); assert.equal(ringed.strokes, cells); }
        assert.equal(catalog.updateObject(o, { props: { circle: 'yes' } }).props.circle, false, '非布尔值清理成 false');
      }
    });

    await ok('12 种器材 × 多种参数 × 浅 / 深色 × 大小 / 缩略图：零报错、参数有限、有描边和填充', () => {
      for (const kind of DIAG) {
        const spec = catalog.OBJECT_CATALOG[kind];
        const variants = [{}, { labels: false }];
        for (const f of spec.fields) {
          if (f.type === 'boolean') variants.push({ [f.key]: !catalog.createObject(kind, 0, 0).props[f.key] });
          else if (f.type !== 'text') variants.push({ [f.key]: f.min ?? -1 }, { [f.key]: f.max ?? 1 });
        }
        variants.push({ uy: NaN, ux: Infinity, ratio: 'x', turns: -9, series: 99, deflect: 1e9 });
        for (const props of variants) for (const [scale, size] of [[1000, 1], [96, 1], [1000, .15], [3000, 3]]) for (const dark of [false, true]) {
          const c = canvas(), o = catalog.createObject(kind, .5, .4);
          o.props = { ...o.props, ...props }; o.w *= size; o.h *= size; o.rot = .3;
          drawObj.drawObj(dctx(c, scale, dark), o);
          assert.ok(c.ops.some((x) => x.name === 'stroke'), kind + ' stroke'); if (!Object.keys(props).length) assert.ok(c.ops.some((x) => x.name === 'fill'), kind + ' fill');
          assert.equal(c.ops.filter((x) => x.name === 'save').length, c.ops.filter((x) => x.name === 'restore').length, kind + ' save/restore 成对');
        }
      }
      // 缺数据 / 未知种类直接返回，不抛错
      const c = canvas(); diag.drawPhysDiag(dctx(c), { id: 'x', kind: 'diag-unknown', x: 0, y: 0, w: .3, h: .2, rot: 0, props: {} }, '#000'); assert.equal(c.ops.length, 0);
    });

    await ok('图形都在器材外框里（线条外扩 ≤ 3%），绘图库 84×48 缩略图不裁切、主体足够大', () => {
      const report = [];
      for (const kind of DIAG) {
        const o = catalog.createObject(kind, 0, 0);
        const fields = catalog.OBJECT_CATALOG[kind].fields;
        const variants = [{}, ...fields.flatMap((f) => f.type === 'boolean' ? [{ [f.key]: !o.props[f.key] }] : f.type === 'text' ? [] : [{ [f.key]: f.min ?? -1 }, { [f.key]: f.max ?? 1 }])];
        for (const props of variants) {
          const c = canvas(true); drawObj.drawObj(dctx(c), { ...o, props: { ...o.props, ...props } });
          const tx = o.w * .03, ty = o.h * .03;
          // V190_REPORT=1：打印模型坐标下的实际范围（调 DIAG_SIZE 用），不做断言
          if (process.env.V190_REPORT) { const [mw] = diag.DIAG_SIZE[kind], k = mw / o.w; console.log(kind, JSON.stringify(props), [c.box.x0, c.box.x1, c.box.y0, c.box.y1].map((v) => (v * k).toFixed(2)).join(' '), 'size', diag.DIAG_SIZE[kind].join('×')); continue; }
          assert.ok(c.box.x0 >= -o.w / 2 - tx && c.box.x1 <= o.w / 2 + tx && c.box.y0 >= -o.h / 2 - ty && c.box.y1 <= o.h / 2 + ty,
            `${kind} ${JSON.stringify(props)} 超出外框：${JSON.stringify(c.box)} vs ±${(o.w / 2).toFixed(3)} × ±${(o.h / 2).toFixed(3)}`);
          report.push([kind, ((c.box.x1 - c.box.x0) / o.w).toFixed(2), ((c.box.y1 - c.box.y0) / o.h).toFixed(2)]);
        }
        if (process.env.V190_REPORT) continue;
        // 和 ObjectPreview 同样的算法：画布 84×48，四周留白
        const s = Math.min((84 - 16) / (o.w + .025), (48 - 12) / (o.h + .025)), c = canvas();
        drawObj.drawObj({ ctx: c.ctx, scale: s, dark: true, color: (x) => COLORS[x] ?? '#ccc' }, o);
        assert.ok(c.box.x0 * s >= -42 && c.box.x1 * s <= 42 && c.box.y0 * s >= -24 && c.box.y1 * s <= 24, kind + ' 缩略图裁切');
        assert.ok((c.box.x1 - c.box.x0) * s >= 40 || (c.box.y1 - c.box.y0) * s >= 24, `${kind} 缩略图太小：${((c.box.x1 - c.box.x0) * s).toFixed(0)}×${((c.box.y1 - c.box.y0) * s).toFixed(0)}px`);
        assert.ok(!c.ops.some((x) => x.name === 'fillText'), kind + ' 缩略图里不写小字（免得糊成一团）');
      }
      const fill = report.filter((r) => Number(r[1]) < .7 && Number(r[2]) < .7);
      assert.deepEqual(fill, [], '外框里不能留大片空白');
    });

    await ok('源码：双击只给选择 / 套索 / 文字，去掉单击延迟；浮层弹层选择器、Alt+B、切换栏避让都在', () => {
      const ink = src('src/ink/InkLayer.tsx');
      assert.match(ink, /const DBL_TOOLS: Tool\[\] = \['select', 'lasso', 'text'\];/);
      assert.ok(!/pendingTap|flushTap|isTap\s*&&/.test(ink), '不再有单击延迟');
      assert.match(ink, /isPenEraser\(e\)/); assert.match(ink, /hwErase/);
      const dock = src('src/dock/DockApp.tsx');
      assert.match(dock, /querySelectorAll<HTMLElement>\('[^']*\.tdock-docs[^']*'\)/, 'useWindowShape 把快切菜单算作弹层');
      assert.match(dock, /data-qa="dock-swap"/); assert.match(dock, /data-qa="dock-docs"/); assert.match(dock, /isSwapKey\(e\)/);
      assert.match(src('src/student/StudentApp.tsx'), /canDrive && isSwapKey\(e\)/);
      assert.match(src('src/stage/boardSwap.ts'), /e\.code === 'KeyB'/);
      assert.match(src('src/styles/desk.css'), /\.drail-tab \{ top: 14px; transform: none; \}/);
      const tp = src('src/ui/ToolPalette.tsx');
      assert.match(tp, /toggleToolForKey\(/); assert.match(tp, /data-circle-mode=/); assert.match(tp, /circleCenterMark/); assert.match(tp, /className="tp-colors"/);
      assert.match(src('src/physics/edit/SelectionEditor.tsx'), /showCenter/);
      assert.match(src('src/physics/drawObj.ts'), /startsWith\('diag-'\)\) drawPhysDiag/);
    });
  } finally { cleanup(); }
  console.log(JSON.stringify({ status: 'PASS', checks: n, diagKinds: 12, evidence: '纯逻辑 + 假 Canvas2D 命令 / 范围检查 + 源码静态检查；不是真机课堂测试' }, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
