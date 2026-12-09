// 学生画面的「桌面」：黑板垫底，课件可以占满画面、一键左右分屏（课件+黑板 / 双课件 / 同课件双页），也可以变成浮在黑板上的窗口（拖动、四边缩放、并排）。
// 学生窗口和教师端的学生画面监视器都用它，两边看到的一模一样。
import { useRef, useState, type CSSProperties } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Maximize2, Minus, PictureInPicture2, ScrollText, X } from 'lucide-react';
import { defaultView, useStore } from '../lib/store';
import { BASE, latestBoard, pageLabel, visibleLayers } from '../lib/desk';
import { clampY, isLong, longMaterial } from '../lib/longBoard';
import type { Author, DeskWin, Material, Tool, View } from '../lib/types';
import { Stage } from './Stage';
import { seekLong } from './longNav';
import { cropPageRegion, usePageCrop } from '../ink/pasteImage';
import '../styles/desk.css';

type Rect = DeskWin['rect'];
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;
type Edge = typeof EDGES[number] | 'move';

export interface DeskProps {
  author: Author; tool: Tool; color: string; size: number;
  /** 能不能挪窗口、切换、关闭（学生工具锁定时只能看） */
  canArrange: boolean;
  /** 教师端监视器里是缩小显示：标题栏更矮 */
  compact?: boolean;
  onWheel?: (e: React.WheelEvent) => void;
}

/** 窗口位置限制在画面里：至少露出标题栏，不能缩到太小 */
export function clampRect([x, y, w, h]: Rect): Rect {
  w = Math.min(1, Math.max(0.12, w)); h = Math.min(1, Math.max(0.12, h));
  return [Math.min(1 - 0.06, Math.max(-w + 0.08, x)), Math.min(1 - 0.05, Math.max(0, y)), w, h];
}

/** 分屏比例限制在 25% ~ 75% */
export function clampSplitRatio(r: number): number {
  return Math.min(0.75, Math.max(0.25, Number.isFinite(r) ? r : 0.5));
}

/** 页内无闪框选复制覆盖层：直接在当前页拉框（不弹全屏黑遮罩），松手自动高清裁切写入剪贴板与粘贴槽 */
function PageCropLayer({ rootRef, leftMat, leftView, rightMat, rightView }: {
  rootRef: React.RefObject<HTMLDivElement | null>;
  leftMat: Material; leftView: View;
  rightMat?: Material | null; rightView?: View | null;
}) {
  const active = usePageCrop((s) => s.active);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number; pageRect: DOMRect; side: 'left' | 'right' } | null>(null);
  if (!active) return null;

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault(); e.stopPropagation();
    const root = rootRef.current;
    if (!root) return;
    // 在分屏模式下判断指针落在左侧还是右侧半屏的 .page 上；单屏直接取当前 .page
    const rightPane = root.querySelector('.desk-pane.right') as HTMLElement | null;
    const inRight = !!(rightPane && rightMat && rightView && rightPane.contains(document.elementFromPoint(e.clientX, e.clientY)));
    const scopeEl = inRight ? rightPane! : (root.querySelector('.desk-pane.left') ?? root.querySelector('[data-cur-stage]') ?? root);
    const pageEl = (scopeEl.querySelector('.page') ?? root.querySelector('.page')) as HTMLElement | null;
    if (!pageEl) return;
    const pr = pageEl.getBoundingClientRect();
    if (pr.width < 10 || pr.height < 10) return;
    const target = e.currentTarget;
    try { target.setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }
    const clampPt = (cx: number, cy: number) => ({
      x: Math.max(pr.left, Math.min(pr.right, cx)),
      y: Math.max(pr.top, Math.min(pr.bottom, cy)),
    });
    const p0 = clampPt(e.clientX, e.clientY);
    let cur = { x0: p0.x, y0: p0.y, x1: p0.x, y1: p0.y, pageRect: pr, side: (inRight ? 'right' : 'left') as 'left' | 'right' };
    setBox(cur);
    const move = (ev: PointerEvent) => {
      const p = clampPt(ev.clientX, ev.clientY);
      cur = { ...cur, x1: p.x, y1: p.y };
      setBox(cur);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      setBox(null);
      const w = Math.abs(cur.x1 - cur.x0), h = Math.abs(cur.y1 - cur.y0);
      usePageCrop.setState({ active: false });
      if (w < 8 || h < 8) return;
      const nx = (Math.min(cur.x0, cur.x1) - pr.left) / pr.width;
      const ny = (Math.min(cur.y0, cur.y1) - pr.top) / pr.height;
      const nw = w / pr.width;
      const nh = h / pr.height;
      const mat = cur.side === 'right' && rightMat ? rightMat : leftMat;
      const view = cur.side === 'right' && rightView ? rightView : leftView;
      void cropPageRegion(mat, view, [nx, ny, nw, nh]).catch(() => {});
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const rootRect = rootRef.current?.getBoundingClientRect();
  const selStyle: CSSProperties | undefined = box && rootRect ? {
    left: Math.min(box.x0, box.x1) - rootRect.left,
    top: Math.min(box.y0, box.y1) - rootRect.top,
    width: Math.abs(box.x1 - box.x0),
    height: Math.abs(box.y1 - box.y0),
  } : undefined;

  return (
    <div className="page-crop-layer" data-qa="page-crop-layer" onPointerDown={onDown}>
      <div className="page-crop-pill">
        <span>拖动框选本页图块复制 · 翻页后按 Ctrl+V 贴上</span>
        <button onClick={() => usePageCrop.setState({ active: false })} aria-label="取消框选"><X size={13} /></button>
      </div>
      {selStyle && <div className="page-crop-rect" data-qa="page-crop-rect" style={selStyle} />}
    </div>
  );
}

export function Desk({ author, tool, color, size, canArrange, compact, onWheel }: DeskProps) {
  const desk = useStore((s) => s.desk);
  const pgm = useStore((s) => s.pgm);
  const pgmMat = useStore((s) => s.pgmMat);
  const splitView = useStore((s) => s.splitView);
  const box = useRef<HTMLDivElement>(null);
  // 拖动 / 缩放过程中只改本地，松手再同步（不刷屏）
  const [live, setLive] = useState<{ id: string; rect: Rect } | null>(null);
  const [liveRatio, setLiveRatio] = useState<number | null>(null);
  const L = visibleLayers(desk, pgmMat, pgm);
  const st = () => useStore.getState();

  // 左右分屏中间 6px 分割线拖动（25%~75%）与双击复位 50:50
  const startSplitDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canArrange || e.button !== 0 || !splitView) return;
    e.preventDefault(); e.stopPropagation();
    const el = box.current; if (!el) return;
    const B = el.getBoundingClientRect();
    if (B.width < 40) return;
    const target = e.currentTarget;
    try { target.setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }
    let last = splitView.ratio;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 2) return;
      moved = true;
      last = clampSplitRatio((ev.clientX - B.left) / B.width);
      setLiveRatio(last);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      setLiveRatio(null);
      const cur = st().splitView;
      if (moved && cur) st().setShared({ splitView: { ...cur, ratio: +last.toFixed(3) } });
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  // 分屏右侧如果是长黑板，拖动右侧滑条滚动右屏
  const seekRightLong = (y: number) => {
    const cur = st(), sv = cur.splitView;
    if (!sv || !sv.rightId) return;
    const rMat = sv.kind === 'same' ? cur.pgmMat : cur.desk.find((w) => w.id === sv.rightId)?.mat;
    if (!rMat || !isLong(rMat)) return;
    const rv0 = sv.rightView ?? defaultView(rMat);
    const nextRv: View = { ...rv0, page: 0, slide: 0, fit: 'page', region: undefined, y: clampY(rMat, y) };
    const nextDesk = sv.kind === 'same' ? undefined : cur.desk.map((w) => (w.id === sv.rightId ? { ...w, view: nextRv } : w));
    cur.setShared({ ...(nextDesk ? { desk: nextDesk } : {}), splitView: { ...sv, rightView: nextRv, activeSide: 'right' } });
  };

  // 分屏模式中在「课件+黑板」右侧快速切换普通黑板 / 长黑板
  const toggleRightLongBoard = () => {
    const cur = st(), sv = cur.splitView;
    if (!sv || sv.kind !== 'board') return;
    const rWin = cur.desk.find((w) => w.id === sv.rightId);
    const wantLong = !isLong(rWin?.mat);
    const existing = latestBoard(cur.desk, wantLong);
    if (existing && existing.id !== cur.pgmMat.id) {
      cur.setShared({ splitView: { ...sv, rightId: existing.id, rightView: existing.view, activeSide: 'right' } });
      return;
    }
    const nb = wantLong
      ? longMaterial(cur.desk.filter((w) => isLong(w.mat)).length + 1)
      : { ... cur.desk.find((w) => w.id === BASE)?.mat ?? pgmMat, id: 'board-' + Date.now().toString(36), kind: 'board' as const, long: false, title: '课堂黑板', pages: [{ w: 1600, h: 900 }], total: 1 };
    const nv = defaultView(nb);
    const nextDesk = [...cur.desk, { id: nb.id, mat: nb, view: nv, rect: [0, 0, 1, 1] as Rect, mode: 'max' as const, z: 1, at: Date.now() }];
    cur.setShared({ desk: nextDesk, splitView: { ...sv, rightId: nb.id, rightView: nv, activeSide: 'right' } });
  };

  // 左右分屏视图分支
  if (splitView) {
    const rightMat = splitView.kind === 'same'
      ? pgmMat
      : (splitView.rightId === pgmMat.id ? pgmMat : desk.find((w) => w.id === splitView.rightId)?.mat);
    const rightView = splitView.rightView
      ?? (splitView.kind === 'same' ? defaultView(pgmMat, { page: Math.min(pgmMat.pages.length - 1, pgm.page + 1) }) : desk.find((w) => w.id === splitView.rightId)?.view)
      ?? defaultView(rightMat ?? pgmMat);

    if (rightMat) {
      const ratio = clampSplitRatio(liveRatio ?? splitView.ratio ?? 0.5);
      const leftActive = splitView.activeSide !== 'right';
      const rightActive = splitView.activeSide === 'right';
      const leftLong = isLong(pgmMat), rightLong = isLong(rightMat);
      const leftLabel = pageLabel(pgmMat, pgm), rightLabel = pageLabel(rightMat, rightView);

      const paneWheel = (side: 'left' | 'right', mat: Material, view: View) => (e: React.WheelEvent) => {
        if (!canArrange) return;
        if (isLong(mat) && !e.ctrlKey) {
          e.preventDefault();
          const dy = (e.deltaY > 0 ? 1 : -1) * (9 / 16) * 0.35;
          if (side === 'left') seekLong((view.y ?? 0) + dy);
          else seekRightLong((view.y ?? 0) + dy);
          return;
        }
        if (side !== st().splitView?.activeSide) st().setSplitActive(side);
        onWheel?.(e);
      };

      return (
        <div
          className={'desk is-split' + (compact ? ' compact' : '')}
          ref={box}
          data-qa="desk-split"
          data-split-kind={splitView.kind}
          data-split-active={splitView.activeSide}
          data-desk-cur={pgmMat.id}
        >
          <div
            className={'desk-pane left' + (leftActive ? ' active' : '')}
            data-qa="split-pane-left"
            data-cur-stage={leftActive ? '' : undefined}
            style={{ width: `calc(${(ratio * 100).toFixed(2)}% - 3px)` }}
            onPointerDownCapture={() => { if (canArrange) st().setSplitActive('left'); }}
          >
            <Stage
              key={'split-L-' + pgmMat.id}
              scope="program"
              mat={pgmMat}
              view={pgm}
              author={author}
              tool={tool}
              color={color}
              size={size}
              inkEnabled={true}
              overlays={leftActive}
              boardFill
              onWheel={paneWheel('left', pgmMat, pgm)}
              onSeek={canArrange ? seekLong : undefined}
            />
            <div className="dpane-bar" onPointerDown={(e) => e.stopPropagation()}>
              <span className="dpane-t" title={pgmMat.title}>{pgmMat.title}</span>
              {leftLabel && (
                <span className="dpane-nav">
                  {canArrange && <button data-qa="split-left-prev" onClick={() => st().stepSplitSide('left', -1)} aria-label="左屏上一页">{leftLong ? <ChevronUp size={13} /> : <ChevronLeft size={13} />}</button>}
                  <b className="num" data-qa="split-left-page">{leftLabel}</b>
                  {canArrange && <button data-qa="split-left-next" onClick={() => st().stepSplitSide('left', 1)} aria-label="左屏下一页">{leftLong ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>}
                </span>
              )}
            </div>
          </div>

          <div
            className={'desk-divider' + (liveRatio !== null ? ' dragging' : '')}
            data-qa="split-divider"
            onPointerDown={startSplitDrag}
            onDoubleClick={() => { if (canArrange && st().splitView) st().setShared({ splitView: { ...st().splitView!, ratio: 0.5 } }); }}
            title="拖动调整左右分屏比例（25%~75%） · 双击恢复 50:50"
          >
            <i />
          </div>

          <div
            className={'desk-pane right' + (rightActive ? ' active' : '')}
            data-qa="split-pane-right"
            data-cur-stage={rightActive ? '' : undefined}
            style={{ width: `calc(${((1 - ratio) * 100).toFixed(2)}% - 3px)` }}
            onPointerDownCapture={() => { if (canArrange) st().setSplitActive('right'); }}
          >
            <Stage
              key={'split-R-' + rightMat.id}
              scope="program"
              mat={rightMat}
              view={rightView}
              author={author}
              tool={tool}
              color={color}
              size={size}
              inkEnabled={true}
              overlays={rightActive}
              boardFill
              onWheel={paneWheel('right', rightMat, rightView)}
              onSeek={canArrange ? seekRightLong : undefined}
            />
            <div className="dpane-bar" onPointerDown={(e) => e.stopPropagation()}>
              <span className="dpane-t" title={rightMat.title}>{rightMat.title}</span>
              {canArrange && splitView.kind === 'board' && rightMat.kind === 'board' && (
                <button className="dpane-act" onClick={toggleRightLongBoard} title={rightLong ? '切换为分页普通黑板' : '切换为可无限下拉的长黑板'}>
                  <ScrollText size={12} />{rightLong ? '普通板' : '长黑板'}
                </button>
              )}
              {rightLabel && (
                <span className="dpane-nav">
                  {canArrange && <button data-qa="split-right-prev" onClick={() => st().stepSplitSide('right', -1)} aria-label="右屏上一页">{rightLong ? <ChevronUp size={13} /> : <ChevronLeft size={13} />}</button>}
                  <b className="num" data-qa="split-right-page">{rightLabel}</b>
                  {canArrange && <button data-qa="split-right-next" onClick={() => st().stepSplitSide('right', 1)} aria-label="右屏下一页">{rightLong ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>}
                </span>
              )}
              {canArrange && (
                <span className="dpane-acts">
                  <button data-qa="split-swap" onClick={() => st().swapSplit()} title="左右互换" aria-label="左右互换"><ArrowLeftRight size={12} /></button>
                  <button className="x" data-qa="split-close" onClick={() => st().closeSplit()} title="退出分屏" aria-label="退出分屏"><X size={13} /></button>
                </span>
              )}
            </div>
          </div>

          <PageCropLayer rootRef={box} leftMat={pgmMat} leftView={pgm} rightMat={rightMat} rightView={rightView} />
        </div>
      );
    }
  }

  const start = (w: DeskWin, edge: Edge) => (e: React.PointerEvent) => {
    if (!canArrange || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const el = box.current; if (!el) return;
    const B = el.getBoundingClientRect(), r0 = w.rect, x0 = e.clientX, y0 = e.clientY;
    const target = e.currentTarget as HTMLElement;
    try { target.setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }
    if (w.id !== pgmMat.id) st().focusWin(w.id);
    let last: Rect = r0, moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / B.width, dy = (ev.clientY - y0) / B.height;
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      let [x, y, ww, hh] = r0;
      if (edge === 'move') { x += dx; y += dy; }
      else {
        if (edge.includes('e')) ww += dx;
        if (edge.includes('s')) hh += dy;
        if (edge.includes('w')) { const nw = Math.max(0.12, ww - dx); x += ww - nw; ww = nw; }
        if (edge.includes('n')) { const nh = Math.max(0.12, hh - dy); y += hh - nh; hh = nh; }
      }
      last = clampRect([x, y, ww, hh]);
      setLive({ id: w.id, rect: last });
    };
    const up = () => {
      target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up);
      if (moved) st().setWin(w.id, { rect: last });
      setLive(null);
    };
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', up); target.addEventListener('pointercancel', up);
  };

  const stageFor = (w: DeskWin, cur: boolean) => (
    <Stage
      key={w.id}
      scope="program"
      mat={cur ? pgmMat : w.mat}
      view={cur ? pgm : w.view}
      author={author}
      tool={cur ? tool : 'pointer'}
      color={color}
      size={size}
      inkEnabled={cur}
      overlays={cur}
      boardFill
      onWheel={cur ? onWheel : undefined}
      onSeek={cur && canArrange ? seekLong : undefined}
    />
  );

  if (L.full) {
    return (
      <div className={'desk' + (compact ? ' compact' : '')} ref={box} data-desk-cur={L.full.id}>
        <div className="desk-full" data-cur-stage>{stageFor(L.full, true)}</div>
        {canArrange && L.full.id !== BASE && (
          <div className="desk-fullbar">
            <button onClick={() => st().setWin(L.full!.id, { mode: 'normal' })} data-tip="变成窗口 · 浮在黑板上，可拖动、拖边缩放、并排"><PictureInPicture2 size={compact ? 11 : 14} /></button>
            <button onClick={() => st().setWin(L.full!.id, { mode: 'min' })} data-tip="收起 · 回到黑板，在左侧切换栏里点它再打开"><Minus size={compact ? 11 : 14} /></button>
            <button onClick={() => st().closeWin(L.full!.id)} data-tip="关闭这个课件"><X size={compact ? 11 : 14} /></button>
          </div>
        )}
        <PageCropLayer rootRef={box} leftMat={pgmMat} leftView={pgm} />
      </div>
    );
  }

  const base = L.base;
  const baseCur = base?.id === pgmMat.id;
  return (
    <div className={'desk' + (compact ? ' compact' : '')} ref={box} data-desk-cur={pgmMat.id}>
      {base && (
        <div className="desk-base" data-cur-stage={baseCur ? '' : undefined}>
          {stageFor(base, baseCur)}
          {!baseCur && canArrange && <div className="desk-catch" onPointerDown={() => st().focusWin(BASE)} data-tip="点一下回到黑板书写" />}
        </div>
      )}
      {/* DOM 顺序保持不变（按 id），叠放靠 z-index：拖动时节点不被挪动，指针捕获才不会丢 */}
      {[...L.floating].sort((a, b) => (a.id < b.id ? -1 : 1)).map((w) => {
        const i = L.floating.indexOf(w);
        const cur = w.id === pgmMat.id;
        const [x, y, ww, hh] = live?.id === w.id ? live.rect : w.rect;
        const style: CSSProperties = { left: x * 100 + '%', top: y * 100 + '%', width: ww * 100 + '%', height: hh * 100 + '%', zIndex: 10 + i };
        const mat = cur ? pgmMat : w.mat;
        return (
          <div key={w.id} className={'dwin' + (cur ? ' cur' : '')} style={style} data-win={w.id}>
            <div className="dwin-bar" onPointerDown={start(w, 'move')} onDoubleClick={() => { if (!canArrange) return; st().setWin(w.id, { mode: 'max' }); st().focusWin(w.id); }}>
              <span className="dwin-t" title={mat.title}>{mat.title}</span>
              <span className="dwin-p num">{pageLabel(mat, cur ? pgm : w.view)}</span>
              {canArrange && (
                <span className="dwin-btns" onPointerDown={(e) => e.stopPropagation()}>
                  <button onClick={() => st().setWin(w.id, { mode: 'min' })} data-tip="收起到侧边切换栏" aria-label="收起"><Minus size={compact ? 10 : 13} /></button>
                  <button onClick={() => { st().setWin(w.id, { mode: 'max' }); st().focusWin(w.id); }} data-tip="占满画面（双击标题栏也可以）" aria-label="占满"><Maximize2 size={compact ? 10 : 12} /></button>
                  <button className="x" onClick={() => st().closeWin(w.id)} data-tip="关闭" aria-label="关闭"><X size={compact ? 10 : 13} /></button>
                </span>
              )}
            </div>
            <div className="dwin-body" data-cur-stage={cur ? '' : undefined}>
              {stageFor(w, cur)}
              {!cur && <div className="desk-catch" onPointerDown={() => canArrange && st().focusWin(w.id)} />}
            </div>
            {canArrange && EDGES.map((e) => <i key={e} className={'dwin-rz rz-' + e} onPointerDown={start(w, e)} />)}
          </div>
        );
      })}
      <PageCropLayer rootRef={box} leftMat={pgmMat} leftView={pgm} />
    </div>
  );
}

/** 当前操作项所在的画面框（放大时按它的宽高比取景） */
export function curStageAspect(root: ParentNode = document): number {
  const el = root.querySelector('[data-cur-stage]') as HTMLElement | null;
  if (!el || !el.clientHeight) return innerWidth / Math.max(1, innerHeight);
  return el.clientWidth / el.clientHeight;
}
