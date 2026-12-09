// 画圆工具的三种方式（1.9.0）。坐标和笔迹一致：页宽 = 1，y 向下。
// 不管怎么画，落笔后都只存外接矩形 [cx-r, cy-r, .5, cx+r, cy+r, .5]：缩放、移动、撤销、同步、导出全都不用改。
import type { Stroke } from '../lib/types';

export type CircleMode = 'box' | 'center' | 'tangent';
export const CIRCLE_MODES: { id: CircleMode; name: string; tip: string }[] = [
  { id: 'box', name: '外接框', tip: '拖出外接矩形画椭圆，按住 Shift 是正圆' },
  { id: 'center', name: '圆心定圆', tip: '先点圆心 O，往外拖拉出半径' },
  { id: 'tangent', name: '切点找圆', tip: '先点圆周上的切点（粒子入射点），拖到哪里哪里就是圆心' },
];
export const isCircleMode = (v: unknown): v is CircleMode => v === 'box' || v === 'center' || v === 'tangent';

interface P { x: number; y: number }

/**
 * center：a 是圆心，b 是圆周上的点；tangent：a 是钉住的切点 P，b（当前笔尖）就是圆心 O。
 * 两种方式半径都是 |ab|，区别只在哪一点当圆心。
 */
export function circleFrom(mode: Exclude<CircleMode, 'box'>, a: P, b: P) {
  const r = Math.hypot(b.x - a.x, b.y - a.y);
  return mode === 'center' ? { cx: a.x, cy: a.y, r } : { cx: b.x, cy: b.y, r };
}

export const circlePts = (c: { cx: number; cy: number; r: number }) => [c.cx - c.r, c.cy - c.r, .5, c.cx + c.r, c.cy + c.r, .5];

/** 课本角度（度，0° 向右、逆时针为正）→ 圆上一点 */
export function arcPoint(cx: number, cy: number, rx: number, ry: number, deg: number) {
  const a = deg * Math.PI / 180;
  return { x: cx + rx * Math.cos(a), y: cy - ry * Math.sin(a) };
}

/** 是否是正圆（外接框接近正方形）：只有正圆才给「圆心 / 圆弧」这些选项 */
export function isRoundCircle(s: Stroke) {
  if (s.tool !== 'ellipse' || s.pts.length < 6) return false;
  const w = Math.abs(s.pts[3] - s.pts[0]), h = Math.abs(s.pts[4] - s.pts[1]);
  return w > 0 && Math.abs(w - h) <= Math.max(w, h) * .02;
}

/** 起止角清理：非有限数丢掉；跨度 ≥ 360° 就是整圆（返回 undefined） */
export function cleanArc(a0: number, a1: number): [number, number] | undefined {
  if (!Number.isFinite(a0) || !Number.isFinite(a1) || Math.abs(a1 - a0) >= 360 || Math.abs(a1 - a0) < .5) return undefined;
  return [Math.round(a0 * 10) / 10, Math.round(a1 * 10) / 10];
}

/**
 * 拖动时的辅助线（只画在本机的 live 层，不进笔迹）：
 * center：圆心点 O + 虚线半径；tangent：圆心点 O、淡虚线半径 OP、过 P 垂直 OP 的切线指示虚线。
 * unit 是 1 个屏幕像素对应的页面单位。
 */
export function drawCircleGuide(ctx: CanvasRenderingContext2D, mode: CircleMode, a: P, b: P, unit: number, color: string) {
  if (mode === 'box') return;
  const { cx, cy, r } = circleFrom(mode, a, b);
  if (r < unit * 2) return;
  const edge = mode === 'center' ? b : a;
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = 'round';
  ctx.lineWidth = 1.4 * unit; ctx.setLineDash([6 * unit, 5 * unit]); ctx.globalAlpha = mode === 'tangent' ? .55 : .8;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(edge.x, edge.y); ctx.stroke();
  if (mode === 'tangent') {
    // 切线方向 = 半径方向转 90°
    const ux = (edge.x - cx) / r, uy = (edge.y - cy) / r, half = Math.max(r * .9, 48 * unit);
    ctx.globalAlpha = .7; ctx.setLineDash([3 * unit, 4 * unit]);
    ctx.beginPath(); ctx.moveTo(edge.x - uy * half, edge.y + ux * half); ctx.lineTo(edge.x + uy * half, edge.y - ux * half); ctx.stroke();
    // 切点 P：空心小圈
    ctx.setLineDash([]); ctx.globalAlpha = .95; ctx.beginPath(); ctx.arc(edge.x, edge.y, 3.2 * unit, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(cx, cy, 3 * unit, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
