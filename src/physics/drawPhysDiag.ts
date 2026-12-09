import type { DrawCtx } from '../ink/draw';
import type { PhysObj } from './model';
import { fillTextPx } from '../ink/pxText';

// 「原理与仪器」：高中物理教材里的 12 张立体 / 原理示意图（示波管、电动机、回旋加速器……）。
// 和化学仪器一样，每张图在自己的模型坐标里画（原点居中、y 向下、单位随意），再等比放进器材外框；
// 立体部分用斜二测：纵深方向往右上画、长度打折。颜色全部走语义色（墨 / 红 / 蓝 / 橙 / 绿 / 紫），
// 浅色黑板、深色黑板、课件页面上自动换成高对比的那一套；面的明暗用同色透明度渐变，不写死颜色。

/**
 * 模型外框 [宽, 高, 中心 x, 中心 y]：按每张图实际画到的范围（含文字标注）量出来、四周留一点边。
 * 画的时候把这个外框等比塞进器材外框并居中，所以选择框贴着图、绘图库缩略图也不会裁切或偏到一边。
 * 改了某张图的画法要重新量：V190_REPORT=1 node test/v190-ink-physics.cjs
 */
export const DIAG_SIZE: Record<string, [number, number, number, number]> = {
  'diag-oscilloscope': [9.65, 5.5, -.5, .26],
  'diag-dc-motor': [10.35, 6.45, .3, .66],
  'diag-galvanometer-3d': [7.75, 8.5, 0, .88],
  'diag-velocity-selector': [10.25, 5.5, .1, .01],
  'diag-mass-spectrometer': [9.5, 7.6, -.17, .03],
  'diag-cyclotron': [9.6, 7.2, 0, .01],
  'diag-mhd': [9.6, 5.7, -.02, .2],
  'diag-hall': [9.45, 6.35, -.2, .22],
  'diag-photoelectric': [8.4, 7.85, .01, .02],
  'diag-energy-levels': [7.15, 7.65, .68, -.07],
  'diag-ac-generator': [10.35, 6.45, .3, .66],
  'diag-flowmeter': [9.7, 5.45, .14, .3],
};

type Pt = readonly [number, number];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const add = (a: Pt, b: Pt, k = 1): Pt => [a[0] + b[0] * k, a[1] + b[1] * k];

/** #rgb / #rrggbb / rgb() → rgba()；认不出的颜色返回 null（调用方退回整体透明度） */
function rgba(c: string, a: number): string | null {
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) c = '#' + [...m[1]].map((x) => x + x).join('');
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (m) return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  const r = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/i.exec(c);
  return r ? `rgba(${r[1]},${r[2]},${r[3]},${a})` : null;
}

interface StrokeOpt { c?: string; w?: number; dash?: boolean; a?: number }

/** 画图小工具：全部在模型坐标里，线宽 lw 已换算成模型单位 */
function kit(d: DrawCtx, col: string, lw: number, pxPerUnit: number, showText: boolean) {
  const { ctx } = d;
  const C = { ink: col, red: d.color('red'), blue: d.color('blue'), green: d.color('green'), orange: d.color('orange'), violet: d.color('violet') };
  const withStroke = (o: StrokeOpt, fn: () => void) => {
    ctx.save(); ctx.strokeStyle = o.c ?? col; ctx.lineWidth = lw * (o.w ?? 1); if (o.a !== undefined) ctx.globalAlpha *= o.a;
    if (o.dash) ctx.setLineDash([lw * 3.2, lw * 2.6]);
    fn(); ctx.restore();
  };
  const trace = (pts: readonly Pt[], close = false) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (close) ctx.closePath(); };
  const line = (a: Pt, b: Pt, o: StrokeOpt = {}) => withStroke(o, () => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); });
  const poly = (pts: readonly Pt[], o: StrokeOpt & { close?: boolean } = {}) => withStroke(o, () => { trace(pts, o.close); ctx.stroke(); });
  /** 面：同色透明填充；给了方向就做成从 a0 到 a1 的明暗渐变（立体感），画布不支持渐变时退回平涂 */
  const face = (pts: readonly Pt[], c: string, a0: number, a1 = a0, dir?: [number, number, number, number], edge: StrokeOpt | null = {}) => {
    ctx.save();
    const g = dir && a0 !== a1 ? linear(dir, [[0, c, a0], [1, c, a1]]) : null;
    if (g) ctx.fillStyle = g; else { ctx.fillStyle = c; ctx.globalAlpha *= (a0 + a1) / 2; }
    trace(pts, true); ctx.fill(); ctx.restore();
    if (edge) poly(pts, { ...edge, close: true });
  };
  const linear = (dir: [number, number, number, number], stops: [number, string, number][]) => {
    const g = typeof ctx.createLinearGradient === 'function' ? ctx.createLinearGradient(dir[0], dir[1], dir[2], dir[3]) : null;
    if (!g || typeof g.addColorStop !== 'function') return null;
    for (const [at, c, a] of stops) { const v = rgba(c, a); if (!v) return null; g.addColorStop(at, v); }
    return g;
  };
  const arrow = (a: Pt, b: Pt, o: StrokeOpt & { head?: number } = {}) => {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), hl = o.head ?? lw * 5.5;
    const tip: Pt = b, back: Pt = [b[0] - Math.cos(ang) * hl * .7, b[1] - Math.sin(ang) * hl * .7];
    line(a, back, o);
    ctx.save(); ctx.fillStyle = o.c ?? col; if (o.a !== undefined) ctx.globalAlpha *= o.a;
    trace([tip, [b[0] - Math.cos(ang - .42) * hl, b[1] - Math.sin(ang - .42) * hl], [b[0] - Math.cos(ang + .42) * hl, b[1] - Math.sin(ang + .42) * hl]], true); ctx.fill(); ctx.restore();
  };
  /** 小箭头头（画在线中间表示电流 / 运动方向） */
  const chevron = (at: Pt, ang: number, c = col, size = lw * 4.5) => {
    ctx.save(); ctx.fillStyle = c;
    trace([[at[0] + Math.cos(ang) * size * .6, at[1] + Math.sin(ang) * size * .6], [at[0] - Math.cos(ang - .5) * size, at[1] - Math.sin(ang - .5) * size], [at[0] - Math.cos(ang + .5) * size, at[1] - Math.sin(ang + .5) * size]], true);
    ctx.fill(); ctx.restore();
  };
  const circle = (x: number, y: number, r: number, o: StrokeOpt & { fill?: string; fa?: number; stroke?: boolean } = {}) => {
    if (o.fill) { ctx.save(); ctx.fillStyle = o.fill; ctx.globalAlpha *= o.fa ?? 1; ctx.beginPath(); ctx.arc(x, y, Math.max(1e-4, r), 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
    if (o.stroke !== false) withStroke(o, () => { ctx.beginPath(); ctx.arc(x, y, Math.max(1e-4, r), 0, Math.PI * 2); ctx.stroke(); });
  };
  const ellipse = (x: number, y: number, rx: number, ry: number, a0 = 0, a1 = Math.PI * 2, o: StrokeOpt & { ccw?: boolean } = {}) =>
    withStroke(o, () => { ctx.beginPath(); ctx.ellipse(x, y, Math.max(1e-4, rx), Math.max(1e-4, ry), 0, a0, a1, !!o.ccw); ctx.stroke(); });
  /** 字：太小（缩略图里）就不写，免得糊成一团 */
  const text = (s: string, x: number, y: number, o: { size?: number; c?: string; italic?: boolean; bold?: boolean; align?: CanvasTextAlign; force?: boolean } = {}) => {
    const size = o.size ?? .34;
    if (!showText && !o.force) return;
    if (size * pxPerUnit < 4.5) return;
    ctx.save(); ctx.fillStyle = o.c ?? col; ctx.textAlign = o.align ?? 'center'; ctx.textBaseline = 'middle';
    const font = o.italic ? (px: number) => `italic ${o.bold ? 700 : 600} ${px}px "Times New Roman", "Cambria Math", serif` : (px: number) => `${o.bold ? 700 : 500} ${px}px "Inter Variable", "Microsoft YaHei UI", sans-serif`;
    fillTextPx(ctx, s, x, y, size, font); ctx.restore();
  };
  /** 物理量符号：斜体，下划线后是下标（U_H、B_1） */
  const sym = (s: string, x: number, y: number, o: { size?: number; c?: string; force?: boolean } = {}) => {
    const [base, sub] = s.split('_'), size = o.size ?? .4;
    if (!sub) { text(base, x, y, { ...o, size, italic: true }); return; }
    text(base, x - size * .18, y, { ...o, size, italic: true });
    text(sub, x + size * .32, y + size * .22, { ...o, size: size * .62, italic: true });
  };
  /** 垂直纸面向里的 ×、向外的 ·（不带外圈，和磁场默认画法一致） */
  const cross = (x: number, y: number, r: number, c = C.blue, a = .8) => { line([x - r, y - r], [x + r, y + r], { c, w: 1.1, a }); line([x - r, y + r], [x + r, y - r], { c, w: 1.1, a }); };
  const dotOut = (x: number, y: number, r: number, c = C.blue, a = .85) => circle(x, y, r, { fill: c, fa: a, stroke: false });
  /** 带电小球：+ / − */
  const charge = (x: number, y: number, r: number, positive: boolean) => {
    const c = positive ? C.red : C.blue;
    circle(x, y, r, { fill: c, fa: .22, c, w: .9 });
    line([x - r * .55, y], [x + r * .55, y], { c, w: 1.1 });
    if (positive) line([x, y - r * .55], [x, y + r * .55], { c, w: 1.1 });
  };
  /** 电表：圆 + 字母 */
  const meter = (x: number, y: number, r: number, letter: string) => { circle(x, y, r, { fill: col, fa: .06 }); text(letter, x, y, { size: r * 1.05, bold: true, force: true }); };
  const dot = (x: number, y: number, r = lw * 1.8, c = col) => circle(x, y, r, { fill: c, stroke: false });
  return { ctx, C, line, poly, face, linear, arrow, chevron, circle, ellipse, text, sym, cross, dotOut, charge, meter, dot, trace, lw };
}
type Kit = ReturnType<typeof kit>;
type Props = PhysObj['props'];
const num = (p: Props, k: string, fb: number) => { const v = p[k]; return typeof v === 'number' && Number.isFinite(v) ? v : fb; };
const flag = (p: Props, k: string, fb: boolean) => { const v = p[k]; return v === undefined ? fb : v === true || v === 'true'; };

export function drawPhysDiag(d: DrawCtx, o: PhysObj, col: string) {
  const size = DIAG_SIZE[o.kind]; if (!size) return;
  const draw = DRAW[o.kind]; if (!draw) return;
  const { ctx } = d, [mw, mh, cx, cy] = size, s = Math.min(o.w / mw, o.h / mh);
  // 线宽按页宽算（和其它器材一样粗细），缩略图里至少 1 像素，不会细到看不见
  const lwPage = Math.max(clamp(Math.min(o.w, o.h) * .011, .0011, .0021), 1.05 / Math.max(1, d.scale));
  ctx.save();
  ctx.scale(s, s); ctx.translate(-cx, -cy); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lwPage / s;
  draw(kit(d, col, lwPage / s, s * d.scale, flag(o.props, 'labels', true)), o.props);
  ctx.restore();
}

// ── 斜二测：纵深往右上 45°、长度减半 ──────────────────────────────
const DEPTH: Pt = [.36, -.32];

const DRAW: Record<string, (k: Kit, p: Props) => void> = {
  // 1. 示波器：示波管（电子枪 → 偏转板 YY′ → 偏转板 XX′ → 荧光屏）
  'diag-oscilloscope': (k, p) => {
    const { C } = k, uy = clamp(num(p, 'uy', .6), -1, 1), ux = clamp(num(p, 'ux', .4), -1, 1);
    const neck = .66, x0 = -4.95, xc = -.9, xs = 3.65, rs = 2.35;
    // 玻璃管：管颈 + 锥体，上亮下暗做出圆柱 / 圆锥的立体感
    k.face([[x0, -neck], [xc, -neck], [xs, -rs], [xs, rs], [xc, neck], [x0, neck]], C.ink, .03, .14, [0, -rs, 0, rs], { a: .9 });
    k.ellipse(x0, 0, .24, neck, 0, Math.PI * 2, { a: .9 });
    // 荧光屏：整个椭圆是屏面（正对观察者的那一面）
    k.ctx.save(); k.ctx.beginPath(); k.ctx.ellipse(xs, 0, .55, rs, 0, 0, Math.PI * 2); k.ctx.fillStyle = C.green; k.ctx.globalAlpha *= .16; k.ctx.fill(); k.ctx.restore();
    k.ellipse(xs, 0, .55, rs, 0, Math.PI * 2, { w: 1.3 });
    // 电子枪：灯丝、阴极、两节加速阳极
    k.poly([[-4.82, -.16], [-4.74, -.05], [-4.82, .05], [-4.74, .16]], { c: C.orange });
    k.face([[-4.62, -.3], [-4.48, -.3], [-4.48, .3], [-4.62, .3]], C.ink, .55);
    for (const [a, b] of [[-4.2, -3.72], [-3.55, -3.12]]) { k.face([[a, -.34], [b, -.34], [b, .34], [a, .34]], C.ink, .08, .22, [0, -.34, 0, .34]); k.ellipse(b, 0, .1, .34); }
    // 偏转板 YY′（上下一对）：带厚度的平板
    const plate = (pts: Pt[], c: string) => k.face(pts, c, .22, .4, [pts[0][0], pts[0][1], pts[2][0], pts[2][1]]);
    const D: Pt = [.22, -.17];
    plate([[-2.75, -.44], [-1.95, -.44], add([-1.95, -.44], D), add([-2.75, -.44], D)], C.ink);
    plate([[-2.75, .5], [-1.95, .5], add([-1.95, .5], D), add([-2.75, .5], D)], C.ink);
    // 偏转板 XX′（前后一对，竖着放）：前一块偏左下、后一块偏右上
    plate(([[-1.62, -.34], [-1.02, -.34], [-1.02, .3], [-1.62, .3]] as Pt[]).map((q) => add(q, D, 1.25)), C.ink);
    // 电子束：加速后直线 → YY′ 间抛物线 → 出板后直线打到屏上
    const yOut = -uy * .2, spot: Pt = [xs - ux * .42, clamp(-uy * 1.55 + ux * .25, -rs + .3, rs - .3)];
    k.ctx.save(); k.ctx.strokeStyle = C.blue; k.ctx.lineWidth = k.lw * 1.5; k.ctx.beginPath(); k.ctx.moveTo(-3.1, 0); k.ctx.lineTo(-2.75, 0);
    k.ctx.quadraticCurveTo(-2.35, 0, -1.95, yOut); k.ctx.lineTo(spot[0], spot[1]); k.ctx.stroke(); k.ctx.restore();
    plate(([[-1.62, -.34], [-1.02, -.34], [-1.02, .3], [-1.62, .3]] as Pt[]).map((q) => add(q, D, -1.25)), C.ink);
    k.circle(spot[0], spot[1], .26, { fill: C.green, fa: .3, stroke: false }); k.circle(spot[0], spot[1], .1, { fill: C.green, stroke: false });
    k.sym('Y', -2.35, -1.05); k.sym('Y′', -2.35, 1.12); k.sym('X', -1.6, 1.1); k.sym('X′', -.95, -1.06);
    k.text('电子枪', -3.9, 1.18); k.text('荧光屏', xs, 2.62 + .05); k.text('亮斑', spot[0] - .78, spot[1] - .05, { size: .3, c: C.green });
    k.text('示波管', -3.9, -1.15, { size: .3 });
  },

  // 2. 直流电动机：N/S 弧形磁极、线圈 abcd、换向器（两个铜半环）、电刷、电源
  'diag-dc-motor': (k, p) => rotor(k, p, 'motor'),
  // 11. 交流发电机：同样的磁极和线圈，换成两个滑环 K / L，外接负载
  'diag-ac-generator': (k, p) => rotor(k, p, 'generator'),

  // 3. 磁电式电流表：立体结构图 / 辐向磁场横截面
  'diag-galvanometer-3d': (k, p) => (flag(p, 'crossSection', false) ? galvanoSection : galvanoBody)(k, p),

  // 4. 速度选择器
  'diag-velocity-selector': (k, p) => {
    const { C } = k, force = flag(p, 'force', true);
    k.face([[-3.6, -2.1], [3.6, -2.1], [3.6, -1.8], [-3.6, -1.8]], C.red, .5, .2, [0, -2.1, 0, -1.8]);
    k.face([[-3.6, 1.8], [3.6, 1.8], [3.6, 2.1], [-3.6, 2.1]], C.blue, .2, .5, [0, 1.8, 0, 2.1]);
    for (let x = -3.2; x <= 3.25; x += 1.05) k.text('+', x, -2.36, { size: .42, c: C.red, bold: true, force: true });
    for (let x = -3.2; x <= 2.1; x += 1.05) k.text('−', x, 2.38, { size: .42, c: C.blue, bold: true, force: true });
    // 正交磁场（垂直纸面向里，不画外圈）；粒子路径与受力标注区空出来，避免 × 压字
    for (const y of [-1.25, -.62, .62, 1.25]) for (let x = -2.9; x <= 3.0; x += .83) if (Math.abs(x + .12) > .9 || Math.abs(y) > 1.35) k.cross(x, y, .13, C.blue, .75);
    k.arrow([-3.25, -1.55], [-3.25, 1.5], { c: C.red, a: .8 }); k.sym('E', -2.9, 1.15, { c: C.red, size: .36 });
    k.sym('B', 3.32, -.95, { c: C.blue });
    // 两道狭缝
    for (const x of [-4.35, 4.35]) { k.line([x, -1.6], [x, -.2], { w: 2.2 }); k.line([x, .2], [x, 1.6], { w: 2.2 }); }
    k.text('S₁', -4.35, -1.88, { size: .3 }); k.text('S₂', 4.35, -1.88, { size: .3 });
    k.line([-4.9, 0], [4.7, 0], { c: C.orange, dash: true, a: .8 }); k.chevron([4.75, 0], 0, C.orange);
    k.charge(-.45, 0, .24, true);
    if (force) {
      k.arrow([-.45, .28], [-.45, 1.35], { c: C.green, w: 1.5 }); k.sym('qE', .05, 1.08, { size: .34, c: C.green });
      k.arrow([-.45, -.28], [-.45, -1.35], { c: C.green, w: 1.5 }); k.sym('qvB', .2, -1.08, { size: .34, c: C.green });
      k.arrow([-.15, 0], [1.25, 0], { c: C.orange, w: 1.4 }); k.sym('v', 1.05, -.3, { size: .36, c: C.orange });
    }
    k.text('v = E / B 的粒子沿直线通过', 3.3, 2.4, { size: .26, align: 'center' });
  },

  // 5. 质谱仪：粒子源 → 加速电场 U →（速度选择器）→ 偏转磁场 B → 底片
  'diag-mass-spectrometer': (k, p) => {
    const { C } = k, sel = flag(p, 'selector', true), ratio = clamp(num(p, 'ratio', 1.5), 1, 2.2);
    const sx = -3.5, top = 0;
    k.face([[-3.95, -3.65], [-3.05, -3.65], [-3.05, -3.05], [-3.95, -3.05]], C.ink, .12, .3, [0, -3.65, 0, -3.05]);
    k.text('粒子源', -2.2, -3.35, { size: .3 });
    // 加速电场：两块水平金属板，中间开小孔
    for (const [y, c, s] of [[-2.75, C.red, '+'], [-2.1, C.blue, '−']] as const) { k.line([-4.35, y], [sx - .13, y], { c, w: 2.4 }); k.line([sx + .13, y], [-2.65, y], { c, w: 2.4 }); k.text(s, -4.6, y, { size: .36, c, bold: true, force: true }); }
    k.sym('U', -2.3, -2.42, { size: .38 });
    if (sel) {
      // 正离子向下运动、B₁ 垂直纸面向里 → 洛伦兹力向右，需向左的电场力平衡，故左负（蓝）右正（红）
      k.line([-4.15, -1.8], [-4.15, -.45], { c: C.blue, w: 2.4 }); k.line([-2.85, -1.8], [-2.85, -.45], { c: C.red, w: 2.4 });
      for (const y of [-1.5, -.8]) { k.cross(-3.82, y, .11); k.cross(-3.18, y, .11); }
      k.sym('B_1', -2.4, -1.12, { size: .34, c: C.blue }); k.text('速度选择器', -1.15, -1.12, { size: .26 });
    }
    k.line([sx, -3.05], [sx, top], { c: C.orange, w: 1.4 }); k.chevron([sx, -1.45 + (sel ? .0 : 0)], Math.PI / 2, C.orange);
    // 偏转磁场区域 + 底片（在磁场上边沿）
    k.face([[-4.35, top], [4.45, top], [4.45, 3.7], [-4.35, 3.7]], C.blue, .03, .09, [0, 0, 0, 3.7], { c: C.blue, a: .5 });
    for (let y = .55; y < 3.6; y += .78) for (let x = -3.9; x < 4.3; x += .82) k.cross(x, y, .1, C.blue, .45);
    k.face([[sx + .5, top - .14], [4.45, top - .14], [4.45, top], [sx + .5, top]], C.ink, .45, .45, undefined, null);
    k.line([-4.35, top], [sx - .14, top], { w: 2 }); k.line([sx + .14, top], [4.45, top], { w: 2 });
    k.text('底片', 3.85, -.42, { size: .3 }); k.text('S', sx - .42, -.38, { size: .32, italic: true });
    k.sym('B_2', 3.95, 3.25, { c: C.blue, size: .38 });
    // 两种粒子：半径比 ratio，打在底片上的 P₁、P₂
    const r1 = 1.5, r2 = Math.min(3.35, r1 * ratio);
    [r1, r2].forEach((r, i) => {
      const c = i ? C.violet : C.orange;
      k.ellipse(sx + r, top, r, r, Math.PI, 0, { c, w: 1.5, ccw: true });
      k.chevron([sx + r, top + r], 0, c);
      k.dot(sx + 2 * r, top, k.lw * 2.4, c);
      k.text(i ? 'P₂' : 'P₁', sx + 2 * r, -.42, { size: .3, c });
      k.text(i ? 'm₂' : 'm₁', sx + r, top + r - .38, { size: .28, c });
    });
  },

  // 6. 回旋加速器：两个 D 形盒（立体）、高频交变电源、竖直磁场、越转越大的螺旋轨迹
  'diag-cyclotron': (k, p) => {
    const { C } = k, turns = Math.round(clamp(num(p, 'turns', 4), 2, 8));
    const cy = -.55, R = 3.35, ky = .42, t = .62, g = .34;
    // 竖直向上的磁感线（在盒子两侧）
    for (const x of [-4.55, 4.55]) k.arrow([x, 2.05], [x, -2.95], { c: C.blue, a: .75 });
    k.sym('B', 4.55, -3.22, { c: C.blue, size: .38 }); k.sym('B', -4.55, -3.22, { c: C.blue, size: .38 });
    // D 形盒：先画看得见的弧形侧壁，再画顶面
    const arc = (cx: number, a0: number, a1: number, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + R * Math.cos(a), cy + ky * R * Math.sin(a)] as Pt; });
    for (const side of [-1, 1]) {
      const cx = side * g / 2, a0 = side < 0 ? Math.PI / 2 : 0, a1 = side < 0 ? Math.PI : Math.PI / 2;
      const rim = arc(cx, a0, a1), wall = [...rim, ...rim.slice().reverse().map((q) => [q[0], q[1] + t] as Pt)];
      k.face(wall, C.ink, .2, .34, [0, cy, 0, cy + ky * R + t]);
      k.line([cx, cy + ky * R], [cx, cy + ky * R + t]);
      const topFace = side < 0 ? arc(cx, -Math.PI / 2, -Math.PI * 1.5, 40) : arc(cx, -Math.PI / 2, Math.PI / 2, 40);
      k.face(topFace, C.ink, .04, .12, [0, cy - ky * R, 0, cy + ky * R], { w: 1.2 });
    }
    // 螺旋轨迹：每过一次缝隙被加速一次，半径按 √n 变大
    const n = turns * 2, r0 = R * .86 / Math.sqrt(n);
    const { ctx } = k; ctx.save(); ctx.strokeStyle = C.orange; ctx.lineWidth = k.lw * 1.35; ctx.beginPath(); ctx.moveTo(0, cy);
    for (let i = 0; i < n; i++) { const r = r0 * Math.sqrt(i + 1); if (i % 2 === 0) ctx.ellipse(0, cy, r, ky * r, 0, -Math.PI / 2, Math.PI / 2, false); else ctx.ellipse(0, cy, r, ky * r, 0, Math.PI / 2, Math.PI * 1.5, false); }
    ctx.stroke(); ctx.restore();
    const rN = r0 * Math.sqrt(n), exitY = cy - ky * rN;
    k.arrow([0, exitY], [3.85, exitY], { c: C.orange, w: 1.35 }); k.text('出口', 3.55, exitY - .36, { size: .28, c: C.orange });
    k.dot(0, cy, k.lw * 2.2, C.orange);
    // 粒子源标注放到缝隙上方空白区并引细线指向圆心，避免压在内圈螺旋线上
    k.line([0, cy - .08], [-1.35, cy - ky * R - .52], { a: .55, w: .75, dash: true });
    k.text('粒子源', -1.82, cy - ky * R - .56, { size: .26 });
    // 高频交变电源
    const wireY = 2.62, foot = (side: number): Pt => { const a = side < 0 ? Math.PI * 2 / 3 : Math.PI / 3; return [side * g / 2 + R * Math.cos(a), cy + ky * R * Math.sin(a) + t]; };
    for (const side of [-1, 1]) { const f = foot(side); k.poly([f, [f[0], wireY], [side * .45, wireY]]); k.dot(f[0], f[1]); }
    k.circle(0, wireY, .45, { fill: C.ink, fa: .05 });
    k.ctx.save(); k.ctx.beginPath(); k.ctx.moveTo(-.27, wireY); k.ctx.bezierCurveTo(-.13, wireY - .32, -.04, wireY - .32, 0, wireY); k.ctx.bezierCurveTo(.04, wireY + .32, .13, wireY + .32, .27, wireY); k.ctx.lineWidth = k.lw; k.ctx.stroke(); k.ctx.restore();
    k.text('高频交变电源', 0, 3.3, { size: .28 });
    k.sym('D_1', -3.45, 1.55, { size: .38 }); k.sym('D_2', 3.45, 1.55, { size: .38 });
  },

  // 7. 磁流体发电机：等离子体穿过正交磁场，正负电荷分别偏到上下电极板，外接电阻 R
  'diag-mhd': (k, p) => {
    const { C } = k, D = add([0, 0], DEPTH, 3.1), x0 = -3.0, x1 = 2.4;
    const slab = (y: number, th: number, c: string) => {
      k.face([[x0, y], [x1, y], add([x1, y], D), add([x0, y], D)], c, .1, .26, [x0, y, x0 + D[0], y + D[1]]);
      k.face([[x0, y], [x1, y], [x1, y + th], [x0, y + th]], c, .3, .45, [0, y, 0, y + th]);
      k.face([[x1, y], add([x1, y], D), add([x1, y + th], D), [x1, y + th]], c, .4, .5);
    };
    // 管道后壁（虚线）、前壁竖边
    k.line(add([x0, -1.3], D), add([x0, 1.3], D), { dash: true, a: .55 }); k.line(add([x1, -1.3], D), add([x1, 1.3], D), { dash: true, a: .55 });
    k.line(add([x0, 1.3], D), add([x1, 1.3], D), { dash: true, a: .55 });
    slab(1.3, .24, C.blue); slab(-1.54, .24, C.red);
    k.line([x0, -1.3], [x0, 1.3], { a: .5 }); k.line([x1, -1.3], [x1, 1.3], { a: .5 });
    for (const y of [-.82, .82]) for (let x = -2.45; x <= 2.0; x += .9) k.cross(x, y, .12, C.blue, .7);
    k.sym('B', 2.05, -.5, { c: C.blue, size: .38 });
    // 等离子体入射
    for (const y of [-.28, 0, .28]) k.arrow([-4.7, y], [-3.2, y], { c: C.orange, w: 1.2 });
    k.sym('v', -3.95, -.62, { c: C.orange, size: .36 }); k.text('等离子体', -3.95, .72, { size: .28 });
    // 正电荷向上偏、负电荷向下偏（qv×B）
    for (const x of [-2.2, -.6]) {
      const bend = (s: number) => { const { ctx } = k; ctx.save(); ctx.strokeStyle = s < 0 ? C.red : C.blue; ctx.lineWidth = k.lw * 1.2; ctx.beginPath(); ctx.moveTo(x + .22, 0); ctx.quadraticCurveTo(x + 1.1, 0, x + 1.35, s * 1.05); ctx.stroke(); ctx.restore(); k.chevron([x + 1.35, s * 1.1], s * Math.PI * .42, s < 0 ? C.red : C.blue); };
      bend(-1); bend(1); k.charge(x, -.12, .14, true); k.charge(x, .16, .14, false);
    }
    for (let x = -2.5; x <= 2.0; x += .75) { k.text('+', x, -1.42, { size: .26, c: C.ink, bold: true, force: true }); k.text('−', x, 1.42, { size: .26, c: C.ink, bold: true, force: true }); }
    k.text('A', -3.4, -1.42, { size: .36, bold: true, force: true }); k.text('B', -3.4, 1.42, { size: .36, bold: true, force: true });
    if (flag(p, 'circuit', true)) {
      k.poly([[x1 + .04, -1.42], [3.95, -1.42], [3.95, -.62]]); k.poly([[3.95, .62], [3.95, 1.42], [x1 + .04, 1.42]]);
      k.face([[3.72, -.62], [4.18, -.62], [4.18, .62], [3.72, .62]], C.ink, .06);
      k.chevron([3.95, -1.0], Math.PI / 2, C.orange); k.sym('I', 4.45, -1.0, { c: C.orange, size: .34 }); k.sym('R', 4.55, 0, { size: .38 });
    }
    k.text('磁流体发电机', 0, 2.75, { size: .28 });
  },

  // 8. 霍尔元件：斜二测长方体（长 a、宽 b、厚 d），电流 I、磁场 B、载流子偏转、霍尔电压 U_H
  'diag-hall': (k, p) => {
    const { C } = k, n = flag(p, 'nType', true), D = add([0, 0], DEPTH, 3.2);
    const FBL: Pt = [-3.2, .95], FBR: Pt = [2.2, .95], FTR: Pt = [2.2, .22], FTL: Pt = [-3.2, .22];
    const BTL = add(FTL, D), BTR = add(FTR, D), BBR = add(FBR, D), BBL = add(FBL, D);
    for (const x of [-1.4, .5, 2.4]) k.arrow([x, 2.45], [x + .02, -2.55], { c: C.blue, a: .55 });
    k.sym('B', 2.75, -2.6, { c: C.blue, size: .38 });
    k.line(BBL, FBL, { dash: true, a: .6 }); k.line(BBL, BBR, { dash: true, a: .6 }); k.line(BBL, BTL, { dash: true, a: .6 });
    k.face([FTL, FTR, BTR, BTL], C.ink, .06, .14, [FTL[0], FTL[1], BTL[0], BTL[1]]);
    k.face([FBL, FBR, FTR, FTL], C.ink, .2, .1, [0, FTL[1], 0, FBL[1]]);
    k.face([FBR, BBR, BTR, FTR], C.ink, .3, .22, [FBR[0], 0, BBR[0], 0]);
    // 电流从左端流进、右端流出
    k.arrow([-4.75, .58], [-3.25, .58], { c: C.orange, w: 1.4 }); k.sym('I', -4.0, .22, { c: C.orange, size: .36 });
    k.arrow([2.85, .2], [4.4, .2], { c: C.orange, w: 1.4 }); k.sym('I', 3.85, -.12, { c: C.orange, size: .36 });
    // 载流子：电子逆着 I 走、偏向前表面；空穴顺着 I 走、也偏向前表面（所以前表面带电正负相反）
    const front = n ? '−' : '+', back = n ? '+' : '−', fc = n ? C.blue : C.red, bc = n ? C.red : C.blue;
    for (const [u, w] of [[.2, .55], [.48, .35], [.76, .6]] as const) {
      const at = add(lerp(FTL, FTR, u), D, w);
      k.charge(at[0], at[1], .13, !n);
      k.arrow([at[0] + (n ? -.18 : .18), at[1]], [at[0] + (n ? -.72 : .72), at[1]], { c: C.orange, w: .9, head: k.lw * 3.6 });
      k.arrow(add(at, D, -.06), add(at, D, -.2), { c: C.green, w: .9, head: k.lw * 3.4 });
    }
    for (let u = .12; u < .95; u += .16) k.text(front, ...lerp([FBL[0], .6], [FBR[0], .6], u), { size: .3, c: fc, bold: true, force: true });
    for (let u = .14; u < .95; u += .16) k.text(back, ...add(lerp(FTL, FTR, u), D, .88), { size: .26, c: bc, bold: true, force: true });
    // 霍尔电压：前、后表面各接一根线到电压表
    const fm: Pt = [-.4, FBL[1]], bm = add(lerp(FTL, FTR, .55), D, 1);
    k.dot(fm[0], fm[1]); k.dot(bm[0], bm[1]);
    k.poly([fm, [fm[0], 2.42], [1.35, 2.42]]); k.poly([bm, [bm[0], -1.72], [4.35, -1.72], [4.35, 2.42], [2.15, 2.42]]);
    k.meter(1.75, 2.42, .4, 'V'); k.sym('U_H', 1.75, 3.05, { size: .36 });
    k.sym('a', -1.85, 1.28, { size: .34 }); k.sym('d', FBL[0] - .36, (FTL[1] + FBL[1]) / 2 + .06, { size: .32 }); k.sym('b', BBR[0] + .25, (FBR[1] + BBR[1]) / 2 + .2, { size: .32 });
    k.text(n ? '载流子：电子（N 型）' : '载流子：空穴（P 型）', -4.8, -2.55, { size: .3, align: 'left' });
  },

  // 9. 光电效应实验：石英光电管 K / A、入射光 hν、分压式滑动变阻器、微安表 G、电压表 V
  'diag-photoelectric': (k, p) => {
    const { C } = k, rev = flag(p, 'reverse', false), ty = -2.3;
    k.ctx.save(); k.ctx.beginPath(); k.ctx.ellipse(0, ty, 2.15, 1.15, 0, 0, Math.PI * 2); const g = k.linear([0, ty - 1.15, 0, ty + 1.15], [[0, C.ink, .02], [1, C.ink, .12]]); k.ctx.fillStyle = g ?? C.ink; if (!g) k.ctx.globalAlpha *= .07; k.ctx.fill(); k.ctx.restore();
    k.ellipse(0, ty, 2.15, 1.15, 0, Math.PI * 2, { w: 1.2 });
    // 阴极 K：半圆柱面（月牙），阳极 A：细杆
    const { ctx } = k; ctx.save(); ctx.beginPath(); ctx.arc(-.55, ty, .9, Math.PI * .68, Math.PI * 1.32); ctx.arc(-.55, ty, .66, Math.PI * 1.3, Math.PI * .7, true); ctx.closePath(); ctx.fillStyle = C.ink; ctx.globalAlpha *= .55; ctx.fill(); ctx.restore();
    k.line([1.15, ty - .5], [1.15, ty + .5], { w: 2.4 });
    k.text('K', -1.96, ty - .88, { size: .36, bold: true, force: true }); k.text('A', 1.5, ty - .62, { size: .36, bold: true, force: true });
    // 入射光：波浪箭头
    for (const off of [-.32, .2]) {
      ctx.save(); ctx.strokeStyle = C.violet; ctx.lineWidth = k.lw * 1.2; ctx.beginPath();
      const a: Pt = [-3.05 + off, -3.7 + off * .2], b: Pt = [-1.55 + off * .5, ty - .3 + off * .4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      for (let i = 0; i <= 40; i++) { const t = i / 40 * (len - .25), w = Math.sin(t * 9) * .09; const x = a[0] + ux * t - uy * w, y = a[1] + uy * t + ux * w; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.stroke(); ctx.restore(); k.chevron([b[0], b[1]], Math.atan2(uy, ux), C.violet);
    }
    k.sym('hν', -3.75, -3.15, { c: C.violet, size: .38 });
    // 光电子：正向电压加速飞向 A；反向电压时减速、飞不到 A 就折回
    if (!rev) { for (const dy of [-.22, .2]) k.arrow([-1.05, ty + dy], [.85, ty + dy * .4], { c: C.blue, w: 1.1, head: k.lw * 3.8 }); }
    else for (const dy of [-.22, .22]) { ctx.save(); ctx.strokeStyle = C.blue; ctx.lineWidth = k.lw * 1.1; ctx.setLineDash([k.lw * 2.5, k.lw * 2]); ctx.beginPath(); ctx.moveTo(-1.05, ty + dy); ctx.quadraticCurveTo(.55, ty + dy * 2.2, -.45, ty + dy * 3); ctx.stroke(); ctx.restore(); }
    k.text('e⁻', -.1, ty + .62, { size: .3, c: C.blue });
    // 外电路：K 接变阻器左端 a，A 经微安表 G 接滑片 P；电压表 V 并在光电管两端；电源接变阻器两端（分压）
    const L = -3.65, Rr = 3.65, ry = 1.9, by = 3.0;
    k.poly([[-1.45, ty], [-2.15, ty], [L, ty], [L, by], [-.12, by]]);
    k.poly([[1.15, ty], [Rr, ty], [Rr, -.12]]); k.meter(Rr, .3, .42, 'G'); k.poly([[Rr, .72], [Rr, 1.25], [.55, 1.25], [.55, ry - .25]]);
    k.chevron([.55, ry - .22], Math.PI / 2, k.C.ink);
    k.poly([[L, -.85], [-.42, -.85]]); k.poly([[.42, -.85], [Rr, -.85]]); k.meter(0, -.85, .42, 'V');
    for (const q of [[L, -.85], [Rr, -.85], [L, ry]] as Pt[]) k.dot(q[0], q[1], k.lw * 2.2);
    k.poly([[L, ry], [-2.45, ry]]); k.face([[-2.45, ry - .2], [2.45, ry - .2], [2.45, ry + .2], [-2.45, ry + .2]], C.ink, .06);
    k.poly([[2.45, ry], [2.95, ry], [2.95, by], [.12, by]]);
    // 电源：长线是正极。正向电压：右边（接 b、P 一侧）是正极
    const plus = rev ? -1 : 1;
    k.line([.12 * plus, by - .38], [.12 * plus, by + .38], { w: 1.4 }); k.line([-.12 * plus, by - .2], [-.12 * plus, by + .2], { w: 2.6 });
    k.text('+', .42 * plus, by - .5, { size: .3, c: C.red, bold: true, force: true }); k.text('−', -.42 * plus, by - .5, { size: .3, c: C.blue, bold: true, force: true });
    k.sym('P', 1.05, ry - .34, { size: .32 }); k.sym('R', -2.0, ry + .52, { size: .32 }); k.sym('E', 0, by + .62, { size: .32 });
    if (rev) {
      k.text('反向电压 · 测遏止电压', 1.85, -3.62, { size: .27, c: C.red });
      k.sym('U_c', 3.55, -3.62, { size: .3, c: C.red });
    } else {
      k.text('正向电压 · 测饱和电流', 2.25, -3.62, { size: .27, c: C.green });
    }
  },

  // 10. 氢原子能级图：E_n = −13.6 / n² eV，n = 1..5 和 ∞，跃迁箭头（莱曼系 / 巴耳末系）
  'diag-energy-levels': (k, p) => {
    const { C } = k, series = Math.round(clamp(num(p, 'series', 2), 0, 3)), absorb = flag(p, 'absorb', false);
    const top = -3.05, bottom = 3.05, H = bottom - top, gap = .55;
    const E = (n: number) => (n === Infinity ? 0 : -13.6 / (n * n));
    // 先按真实能量线性排，再把挤在一起的高能级往下推开一点（保证每条线和数字都看得清，n=1 仍在真实位置）
    const levels = [Infinity, 5, 4, 3, 2, 1];
    const ys: number[] = [];
    levels.forEach((n, i) => { const lin = top + (-E(n) / 13.6) * H; ys.push(n === 1 ? bottom : i ? Math.max(lin, ys[i - 1] + gap) : lin); });
    const y = (n: number) => ys[levels.indexOf(n)];
    levels.forEach((n, i) => {
      k.line([-2.15, ys[i]], [2.75, ys[i]], { w: n === 1 ? 1.6 : 1.2, dash: n === Infinity });
      k.text(n === Infinity ? '∞' : String(n), -2.6, ys[i], { size: .34, force: true });
      k.text(n === Infinity ? '0' : E(n).toFixed(2).replace('-', '−'), 3.55, ys[i], { size: .3, force: true });
    });
    k.sym('n', -2.6, -3.55, { size: .36, force: true }); k.text('E / eV', 3.55, -3.55, { size: .3, force: true });
    const jump = (from: number, to: number, x: number, c: string) => absorb ? k.arrow([x, y(to) - .02], [x, y(from) + .02], { c, w: 1.3 }) : k.arrow([x, y(from) + .02], [x, y(to) - .02], { c, w: 1.3 });
    if (series === 1 || series === 3) { [2, 3, 4, 5].forEach((m, i) => jump(m, 1, -1.75 + i * .38, C.violet)); k.text('莱曼系（紫外）', .55, (y(2) + y(1)) / 2, { size: .28, c: C.violet, align: 'left' }); }
    if (series === 2 || series === 3) { [3, 4, 5].forEach((m, i) => jump(m, 2, .45 + i * .4, C.red)); k.text('巴耳末系（可见光）', 1.65, y(2) + .38, { size: .28, c: C.red }); }
    if (absorb && series) k.text('吸收光子 · 向高能级跃迁', -.2, bottom + .42, { size: .26 });
    else if (series) {
      // 用真正的斜体与下标拼出 hν = E_m − E_n，避免把下划线原样画出来
      k.text('辐射光子', -1.35, bottom + .42, { size: .26 });
      k.sym('hν', -.45, bottom + .42, { size: .29 });
      k.text('=', .02, bottom + .42, { size: .26 });
      k.sym('E_m', .52, bottom + .42, { size: .29 });
      k.text('−', 1.02, bottom + .42, { size: .26 });
      k.sym('E_n', 1.48, bottom + .42, { size: .29 });
    }
  },

  // 12. 电磁流量计：圆管、流速 v、垂直管道的磁场 B、管壁电极 M / N、电压表
  'diag-flowmeter': (k) => {
    const { C } = k, xl = -3.7, xr = 3.0, r = 1.3, ex = .48;
    k.face([[xl, -r], [xr, -r], [xr, r], [xl, r]], C.ink, .03, .2, [0, -r, 0, r], null);
    k.line([xl, -r], [xr, -r], { w: 1.2 }); k.line([xl, r], [xr, r], { w: 1.2 });
    k.ellipse(xr, 0, ex, r, -Math.PI / 2, Math.PI / 2, { w: 1.2 }); k.ellipse(xr, 0, ex, r, Math.PI / 2, Math.PI * 1.5, { dash: true, a: .5 });
    k.ctx.save(); k.ctx.beginPath(); k.ctx.ellipse(xl, 0, ex, r, 0, 0, Math.PI * 2); k.ctx.fillStyle = C.blue; k.ctx.globalAlpha *= .1; k.ctx.fill(); k.ctx.restore();
    k.ellipse(xl, 0, ex, r, 0, Math.PI * 2, { w: 1.2 });
    for (const y of [-.8, .8]) for (let x = -2.6; x <= 2.5; x += .85) if (Math.abs(x + .3) > .35) k.cross(x, y, .12, C.blue, .65);
    k.sym('B', 2.75, -1.62, { c: C.blue, size: .38 }); k.text('（垂直纸面向里）', 2.65, -2.02, { size: .22 });
    for (const [a, b] of [[-3.2, -1.75], [.25, 1.7]]) k.arrow([a, 0], [b, 0], { c: C.orange, w: 1.5 });
    k.sym('v', -2.45, -.32, { c: C.orange, size: .36 });
    // 正离子受力向上、负离子向下：M 板电势高
    k.charge(1.25, -.55, .14, true); k.arrow([1.25, -.75], [1.25, -1.15], { c: C.green, w: .9, head: k.lw * 3.4 });
    k.charge(1.25, .55, .14, false); k.arrow([1.25, .75], [1.25, 1.15], { c: C.green, w: .9, head: k.lw * 3.4 });
    const ex0 = -.3;
    for (const s of [-1, 1]) k.ctx.fillRect(ex0 - .16, s * r - .08, .32, .16);
    k.poly([[ex0, -r], [ex0, -2.3], [4.15, -2.3], [4.15, -.45]]); k.poly([[ex0, r], [ex0, 2.3], [4.15, 2.3], [4.15, .45]]);
    k.meter(4.15, 0, .45, 'V'); k.sym('U', 4.75, -.62, { size: .34 });
    k.text('M', ex0 - .45, -1.68, { size: .34, bold: true, force: true }); k.text('N', ex0 - .45, 1.68, { size: .34, bold: true, force: true });
    k.text('+', ex0 + .45, -1.62, { size: .3, c: C.red, bold: true, force: true }); k.text('−', ex0 + .45, 1.62, { size: .3, c: C.blue, bold: true, force: true });
    k.sym('D', xl - .78, 0, { size: .34 }); k.line([xl - .55, -r], [xl - .55, r], { a: .5 }); k.chevron([xl - .55, -r + .05], -Math.PI / 2, C.ink, k.lw * 3); k.chevron([xl - .55, r - .05], Math.PI / 2, C.ink, k.lw * 3);
    k.text('电磁流量计', -.6, 2.72, { size: .28 });
  },
};

/**
 * 电动机 / 发电机共用的磁极和线圈：
 * 转轴沿纵深方向（斜二测往右上），线圈 abcd 处在水平位置：ab、cd 两边垂直切割磁感线。
 * 电动机：ab 边电流向里（远离观察者）、cd 边向外，B 从 N 指向 S，左手定则 ab 受力向下、cd 向上；
 * 发电机：线圈外力转动，滑环 K、L 各连线圈一端，经电刷接外电路。
 */
function rotor(k: Kit, p: Props, kind: 'motor' | 'generator') {
  const { C } = k, force = flag(p, 'force', true), cy = -.35;
  const D = add([0, 0], DEPTH, 3.0);
  // 磁极：内侧是凹弧面
  const pole = (side: number, c: string, name: string) => {
    const xo = side * 4.75, xi = side * 2.62, rr = 3.0, a = Math.PI / 6;
    const arcPts = Array.from({ length: 13 }, (_, i) => { const t = (side < 0 ? Math.PI + a : -a) + (side < 0 ? -1 : 1) * 2 * a * i / 12; return [rr * Math.cos(t), cy + rr * Math.sin(t)] as Pt; });
    const pts: Pt[] = [[xo, cy - 1.55], [xi, cy - 1.55], ...arcPts, [xi, cy + 1.55], [xo, cy + 1.55]];
    k.face([[xo, cy - 1.55], [xi, cy - 1.55], add([xi, cy - 1.55], D, .55), add([xo, cy - 1.55], D, .55)], c, .35, .2, [0, cy - 1.55, 0, cy - 1.55 + D[1] * .55]);
    k.face(pts, c, .32, .16, [xo, 0, xi, 0]);
    k.text(name, side * 3.85, cy, { size: .8, bold: true, c, force: true });
  };
  pole(-1, C.red, 'N'); pole(1, C.blue, 'S');
  // 磁感线：N → S
  for (const y of [cy - 1.15, cy + 1.0]) k.arrow([-2.55, y], [2.55, y], { c: C.blue, a: .4, w: .9 });
  k.sym('B', 2.25, cy - 1.45, { c: C.blue, size: .36 });
  // 线圈：a 前左、b 后左、c 后右、d 前右
  const L = 2.6, a: Pt = [-1.62, cy + .55], dP: Pt = [.98, cy + .55], b = add(a, DEPTH, L), c = add(dP, DEPTH, L);
  const mid0 = lerp(a, dP, .5), mid1 = lerp(b, c, .5), coilW = 2.2, cu = C.orange;
  // 转轴（穿过前后两边中点，往前伸出去装换向器 / 滑环）
  const front = add(mid0, DEPTH, -1.9);
  k.line(add(mid1, DEPTH, .9), mid1, { w: 1.6, a: .7 }); k.line(mid0, front, { w: 1.6, a: .7 });
  k.poly([dP, c, b, a], { c: cu, w: coilW });
  // 前边在中间断开，两端引线接到换向器 / 滑环上
  const ring1 = add(mid0, DEPTH, kind === 'motor' ? -1.05 : -.75), ring2 = add(mid0, DEPTH, -1.55), rr = .34;
  if (kind === 'motor') {
    // 换向器：两个铜半环，中间留缝
    k.ellipse(ring1[0], ring1[1], rr, rr, Math.PI * .58, Math.PI * 1.42, { c: cu, w: 2.6 });
    k.ellipse(ring1[0], ring1[1], rr, rr, -Math.PI * .42, Math.PI * .42, { c: cu, w: 2.6 });
    k.poly([a, lerp(a, dP, .36), [ring1[0] - rr * .95, ring1[1] - .02]], { c: cu, w: coilW * .7 });
    k.poly([dP, lerp(a, dP, .64), [ring1[0] + rr * .95, ring1[1] - .02]], { c: cu, w: coilW * .7 });
  } else {
    for (const q of [ring1, ring2]) k.ellipse(q[0], q[1], rr, rr, 0, Math.PI * 2, { c: cu, w: 2.4 });
    k.poly([a, lerp(a, dP, .38), [ring1[0], ring1[1] - rr]], { c: cu, w: coilW * .7 });
    k.poly([dP, lerp(a, dP, .62), add(lerp(a, dP, .62), DEPTH, -1.55), [ring2[0], ring2[1] - rr]], { c: cu, w: coilW * .7 });
  }
  // 电刷：从左下、右下压在环上
  const brushes: [Pt, Pt][] = kind === 'motor'
    ? [[[ring1[0] - rr * .72, ring1[1] + rr * .72], [ring1[0] - rr * .72 - .5, ring1[1] + rr * .72 + .5]], [[ring1[0] + rr * .72, ring1[1] + rr * .72], [ring1[0] + rr * .72 + .5, ring1[1] + rr * .72 + .5]]]
    : [[[ring1[0], ring1[1] + rr], [ring1[0] - .55, ring1[1] + rr + .55]], [[ring2[0], ring2[1] + rr], [ring2[0] + .55, ring2[1] + rr + .55]]];
  for (const [p0, p1] of brushes) k.line(p0, p1, { w: 3.2, a: .75 });
  const by = 2.95, l0 = brushes[0][1], r0 = brushes[1][1];
  k.poly([l0, [l0[0], by], [-.35, by]]); k.poly([r0, [1.95, r0[1]], [1.95, by], [.35, by]]);
  if (kind === 'motor') {
    // 直流电动机电源改为左正右负：电流从左正极经左电刷、左半环流入 a → b → c → d，再回右负极
    k.line([-.1, by - .4], [-.1, by + .4], { w: 1.4 }); k.line([.1, by - .22], [.1, by + .22], { w: 2.6 }); k.line([-.35, by], [-.1, by]); k.line([.1, by], [.35, by]);
    k.text('+', -.45, by - .5, { size: .3, c: C.red, bold: true, force: true }); k.text('−', .45, by - .5, { size: .3, c: C.blue, bold: true, force: true });
    k.text('电源', 0, by + .62, { size: .28 }); k.text('换向器', ring1[0] - 1.25, ring1[1] - .1, { size: .26 });
  } else {
    k.face([[-.35, by - .2], [.35, by - .2], [.35, by + .2], [-.35, by + .2]], C.ink, .08); k.sym('R', 0, by + .58, { size: .34 });
    k.sym('K', ring1[0] - .72, ring1[1] - .26, { size: .32, force: true }); k.sym('L', ring2[0] + .28, ring2[1] - .66, { size: .32, force: true });
    k.text('滑环', ring2[0] + 1.05, ring2[1] + .1, { size: .26 });
  }
  k.text('电刷', l0[0] - .5, l0[1] + .05, { size: .26 });
  // 电流方向（小箭头）：a → b → c → d
  const I = C.orange;
  k.chevron(lerp(a, b, .55), Math.atan2(b[1] - a[1], b[0] - a[0]), I); k.chevron(lerp(b, c, .5), 0, I); k.chevron(lerp(c, dP, .5), Math.atan2(dP[1] - c[1], dP[0] - c[0]), I);
  for (const [q, s] of [[a, 'a'], [b, 'b'], [c, 'c'], [dP, 'd']] as const) k.sym(kind === 'generator' ? s.toUpperCase() : s, q[0] + (q === a ? -.42 : q === b ? -.3 : .3), q[1] + (q === a || q === dP ? .3 : -.28), { size: .32, force: true });
  if (kind === 'motor' && force) {
    // 避开换向器、a 点标注与后端转轴转动弧：ab 受力点靠后、cd 受力点靠前
    const fa = lerp(a, b, .72), fd = lerp(dP, c, .32);
    k.arrow([fa[0], fa[1] + .12], [fa[0], fa[1] + 1.02], { c: C.green, w: 1.5 }); k.sym('F', fa[0] + .34, fa[1] + .82, { c: C.green, size: .34 });
    k.arrow([fd[0], fd[1] - .12], [fd[0], fd[1] - 1.02], { c: C.green, w: 1.5 }); k.sym('F', fd[0] + .36, fd[1] - .82, { c: C.green, size: .34 });
  }
  // 转动方向：电动机 ab 向下、cd 向上 → 逆时针转；发电机外力顺时针转（右手定则得 A→B→C→D 电流）
  const hub = add(mid1, DEPTH, .65);
  if (kind === 'motor') {
    k.ellipse(hub[0], hub[1], .42, .42, Math.PI * 1.15, Math.PI * 1.9, { c: C.green, w: 1.2 });
    k.chevron([hub[0] + .42 * Math.cos(Math.PI * 1.15), hub[1] + .42 * Math.sin(Math.PI * 1.15)], Math.PI * 1.15 - Math.PI / 2, C.green);
    k.text('转动', hub[0] + .72, hub[1] - .42, { size: .24, c: C.green });
  } else {
    k.ellipse(hub[0], hub[1], .42, .42, Math.PI * 1.1, Math.PI * 1.85, { c: C.green, w: 1.2 });
    k.chevron([hub[0] + .42 * Math.cos(Math.PI * 1.85), hub[1] + .42 * Math.sin(Math.PI * 1.85)], Math.PI * 1.85 + Math.PI / 2, C.green);
    k.text('外力转动', hub[0] + .82, hub[1] - .42, { size: .24, c: C.green });
  }
}

/** 磁电式电流表：立体结构（马蹄形磁铁、极靴、软铁芯、线圈、游丝、指针、刻度盘） */
function galvanoBody(k: Kit, p: Props) {
  const { C } = k, cx = 0, cy = 1.25, def = clamp(num(p, 'deflect', .35), -1, 1);
  // 刻度盘：中央零点
  const R = 3.75, a0 = -Math.PI / 2 - .68, a1 = -Math.PI / 2 + .68;
  k.ellipse(cx, cy, R, R, a0, a1, { w: 1.2 }); k.ellipse(cx, cy, R - .32, R - .32, a0, a1, { a: .5 });
  for (let i = 0; i <= 16; i++) { const a = a0 + (a1 - a0) * i / 16, l = i % 4 === 0 ? .32 : .16; k.line([cx + R * Math.cos(a), cy + R * Math.sin(a)], [cx + (R - l) * Math.cos(a), cy + (R - l) * Math.sin(a)], { w: .8 }); }
  for (const [i, s] of [[0, '−'], [8, '0'], [16, '+']] as const) { const a = a0 + (a1 - a0) * i / 16; k.text(s, cx + (R + .32) * Math.cos(a), cy + (R + .32) * Math.sin(a), { size: .3, force: true }); }
  // 马蹄形磁铁 + 极靴
  k.face([[-3.45, -.05], [-2.6, -.05], [-2.6, 2.65], [2.6, 2.65], [2.6, -.05], [3.45, -.05], [3.45, 3.4], [-3.45, 3.4]], C.ink, .1, .26, [0, -.05, 0, 3.4]);
  const shoe = (side: number, c: string, name: string) => {
    const rr = 1.5, a = Math.PI * .2;
    const arc = Array.from({ length: 11 }, (_, i) => { const t = (side < 0 ? Math.PI + a : -a) + (side < 0 ? -1 : 1) * 2 * a * i / 10; return [cx + rr * Math.cos(t), cy + rr * Math.sin(t)] as Pt; });
    k.face([[side * 2.6, cy - 1.05], [side * 1.3, cy - 1.05], ...arc, [side * 1.3, cy + 1.05], [side * 2.6, cy + 1.05]], c, .4, .18, [side * 2.6, 0, side * 1.2, 0]);
    k.text(name, side * 2.05, cy, { size: .55, bold: true, c, force: true });
  };
  shoe(-1, C.red, 'N'); shoe(1, C.blue, 'S');
  // 软铁芯（圆柱，斜二测里端面是真圆）
  k.circle(cx, cy, 1.05, { fill: C.ink, fa: .16 }); k.circle(cx + DEPTH[0] * .5, cy + DEPTH[1] * .5, 1.05, { a: .35, dash: true });
  // 线圈框：两条边在气隙里，随指针一起偏转
  const phi = def * .55, rc = 1.28;
  const side = (s: number): Pt => [cx + s * rc * Math.cos(phi), cy + s * rc * Math.sin(phi)];
  const L = side(-1), Rt = side(1), dd = .9;
  k.poly([add(L, DEPTH, dd), add(Rt, DEPTH, dd)], { c: C.orange, w: 1.6, dash: true, a: .8 });
  k.line(add(L, DEPTH, -dd), add(L, DEPTH, dd), { c: C.orange, w: 2.2 }); k.line(add(Rt, DEPTH, -dd), add(Rt, DEPTH, dd), { c: C.orange, w: 2.2 });
  k.line(add(L, DEPTH, -dd), add(Rt, DEPTH, -dd), { c: C.orange, w: 2.2 });
  // 游丝：转轴前端的平面螺旋
  const sp = add([cx, cy], DEPTH, -1.6), { ctx } = k;
  ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = k.lw * .9; ctx.beginPath();
  for (let i = 0; i <= 80; i++) { const t = i / 80 * Math.PI * 5, r = .05 + .3 * i / 80; const x = sp[0] + r * Math.cos(t), y = sp[1] + r * Math.sin(t); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
  ctx.stroke(); ctx.restore();
  k.line([cx, cy], sp, { w: 1.3, a: .7 });
  // 指针
  const pa = -Math.PI / 2 + def * .62;
  k.line([cx, cy], [cx + (R - .15) * Math.cos(pa), cy + (R - .15) * Math.sin(pa)], { w: 1.4, c: C.red });
  k.dot(cx, cy, k.lw * 2.6);
  k.text('软铁芯', cx - .95, cy - 1.52, { size: .26 });
  k.line([cx - .65, cy - 1.32], [cx - .35, cy - .85], { a: .5, w: .75, dash: true });
  k.text('线圈', Rt[0] + .55, Rt[1] + .92, { size: .26, c: C.orange });
  k.text('游丝', sp[0] - .82, sp[1] + .06, { size: .26 }); k.text('指针', cx + .62 + def * .6, -.85, { size: .26, c: C.red });
}

/** 磁电式电流表横截面：辐向磁场（磁感线都沿半径），线圈两边受力始终和线圈平面垂直 */
function galvanoSection(k: Kit, p: Props) {
  const { C } = k, cx = 0, cy = .5, def = clamp(num(p, 'deflect', .35), -1, 1), rIn = 1.45, rOut = 2.3;
  const R = 3.25, a0 = -Math.PI / 2 - .6, a1 = -Math.PI / 2 + .6;
  k.ellipse(cx, cy, R, R, a0, a1, { w: 1.1 });
  for (let i = 0; i <= 12; i++) { const a = a0 + (a1 - a0) * i / 12, l = i % 3 === 0 ? .3 : .15; k.line([cx + R * Math.cos(a), cy + R * Math.sin(a)], [cx + (R - l) * Math.cos(a), cy + (R - l) * Math.sin(a)], { w: .8 }); }
  k.text('0', cx, cy - R - .3, { size: .3, force: true });
  const pole = (side: number, c: string, name: string) => {
    const a = Math.PI * .26;
    const arc = Array.from({ length: 13 }, (_, i) => { const t = (side < 0 ? Math.PI + a : -a) + (side < 0 ? -1 : 1) * 2 * a * i / 12; return [cx + rOut * Math.cos(t), cy + rOut * Math.sin(t)] as Pt; });
    k.face([[side * 3.75, cy - 1.7], [side * rOut * Math.cos(a), cy - 1.7], ...arc, [side * rOut * Math.cos(a), cy + 1.7], [side * 3.75, cy + 1.7]], c, .36, .16, [side * 3.75, 0, side * 1.6, 0]);
    k.text(name, side * 3.15, cy, { size: .6, bold: true, c, force: true });
  };
  pole(-1, C.red, 'N'); pole(1, C.blue, 'S');
  k.circle(cx, cy, rIn, { fill: C.ink, fa: .16, w: 1.2 });
  // 辐向磁感线：N 极面 → 铁芯 → S 极面
  for (let i = -2; i <= 2; i++) {
    const t = i * Math.PI * .11;
    k.arrow([cx - rOut * Math.cos(t) + .05, cy + rOut * Math.sin(t)], [cx - (rIn + .08) * Math.cos(t), cy + (rIn + .08) * Math.sin(t)], { c: C.blue, a: .7, w: .9 });
    k.arrow([cx + (rIn + .05) * Math.cos(t), cy + (rIn + .05) * Math.sin(t)], [cx + (rOut - .06) * Math.cos(t), cy + (rOut - .06) * Math.sin(t)], { c: C.blue, a: .7, w: .9 });
  }
  // 线圈两边的截面与安培力随偏转方向自洽：右偏（顺时针）时左向外（·）受向上力、右向里（×）受向下力；左偏时反向
  const phi = def * .5, rc = (rIn + rOut) / 2, cw = def >= 0;
  const L: Pt = [cx - rc * Math.cos(phi), cy - rc * Math.sin(phi)], Rt: Pt = [cx + rc * Math.cos(phi), cy + rc * Math.sin(phi)];
  k.line(L, Rt, { c: C.orange, dash: true, a: .6 });
  for (const [q, into] of [[L, !cw], [Rt, cw]] as const) { k.circle(q[0], q[1], .24, { fill: C.orange, fa: .18, c: C.orange, w: 1.1 }); if (into) k.cross(q[0], q[1], .12, C.orange, 1); else k.dotOut(q[0], q[1], .07, C.orange, 1); }
  // 切线方向与半径垂直：顺时针力矩时左向上、右向下；逆时针力矩时左向下、右向上
  const sgn = cw ? -1 : 1;
  const tl: Pt = [-Math.sin(phi) * sgn, Math.cos(phi) * sgn], tr: Pt = [Math.sin(phi) * sgn, -Math.cos(phi) * sgn];
  k.arrow(add(L, tl, .3), add(L, tl, 1.05), { c: C.green, w: 1.4 }); k.sym('F', L[0] - .36, L[1] + .78 * sgn, { c: C.green, size: .32 });
  k.arrow(add(Rt, tr, .3), add(Rt, tr, 1.05), { c: C.green, w: 1.4 }); k.sym('F', Rt[0] + .36, Rt[1] - .78 * sgn, { c: C.green, size: .32 });
  const pa = -Math.PI / 2 + def * .55;
  k.line([cx, cy], [cx + (R - .12) * Math.cos(pa), cy + (R - .12) * Math.sin(pa)], { w: 1.3, c: C.red }); k.dot(cx, cy, k.lw * 2.6);
  k.text('软铁芯', cx, cy + .62, { size: .26 }); k.text('辐向磁场', cx, cy + 2.75, { size: .28, c: C.blue }); k.text('线圈', Rt[0] - .58, Rt[1] + .62, { size: .24, c: C.orange });
}
