// 学生画面上的三样小控件：左边「打开的课件」切换栏、右边页面缩略图、右下角翻页和放大。
// 都可以收起成一枚小标签，展开状态只记在本机。
import { useEffect, useRef, useState } from 'react';
import { AppWindow, ArrowLeftRight, Eraser, ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Columns2, GalleryVertical, Layers, Plus, Presentation, Scan, Scissors, ScrollText, X, ZoomIn, ZoomOut, Atom, Globe, Image as ImageIcon, FileText, PanelTop } from 'lucide-react';
import { ROLE, defaultView, stepView, useStore } from '../lib/store';
import { BASE, cascade, deskOrder, pageLabel, panRegion, topZ, zoomRegion } from '../lib/desk';
import type { DeskWin, Material, View } from '../lib/types';
import { PageThumb, usePageImage } from '../ui/PageThumb';
import { hiddenFromStudent } from '../doc/answers';
import { curStageAspect } from './Desk';
import { isLong } from '../lib/longBoard';
import { longWheel, seekLastInk, seekLong } from './longNav';
import { StepToggle } from './StepToggle';
import { clearClass } from '../lib/classReset';
import { canPasteDirectly, togglePageCrop, usePageCrop } from '../ink/pasteImage';
import { prepareMaterial } from '../lib/library';
import { useLib } from '../lib/useLib';

function useOpen(key: string, init: boolean) {
  const [open, setOpen] = useState(() => { const v = localStorage.getItem(key); return v === null ? init : v === '1'; });
  useEffect(() => { localStorage.setItem(key, open ? '1' : '0'); }, [key, open]);
  return [open, setOpen] as const;
}

const KIND_ICON: Partial<Record<Material['kind'], typeof FileText>> = { board: Presentation, sim: Atom, html: Globe, image: ImageIcon, slides: PanelTop };

/** 一项课件的小预览：有图的页用缩略图，黑板 / 演示 / 网页用图标 */
function DeskThumb({ w }: { w: DeskWin }) {
  const ref = useRef<HTMLSpanElement>(null);
  const page = w.mat.pages[Math.min(w.view.page, w.mat.pages.length - 1)];
  const hide = ROLE === 'student' && hiddenFromStudent(w.mat, w.view.page, useStore.getState().revealed, useStore.getState().answerGuard !== false);
  const url = usePageImage(ref, page, 72, hide);
  const I = KIND_ICON[w.mat.kind] ?? FileText;
  return (
    <span ref={ref} className={'drail-th k-' + w.mat.kind}>
      {url ? <img src={url} alt="" draggable={false} /> : <I size={18} strokeWidth={1.7} />}
    </span>
  );
}

export function DeskRail({ canArrange }: { canArrange: boolean }) {
  const desk = useStore((s) => s.desk);
  const pgm = useStore((s) => s.pgm);
  const pgmMat = useStore((s) => s.pgmMat);
  const [open, setOpen] = useOpen('cs.desk.rail', false);
  const list = deskOrder(desk.map((w) => (w.id === pgmMat.id ? { ...w, mat: pgmMat, view: pgm } : w)));
  const docs = desk.filter((w) => w.id !== BASE).length;
  const st = () => useStore.getState();
  if (!open) {
    return (
      <button className="drail-tab" onClick={() => setOpen(true)} data-tip="打开的课件 · 点开快速切换（各自记住页码）" aria-label="展开打开的课件">
        <Layers size={16} />
        <b className="num">{list.length}</b>
        <ChevronRight size={12} />
      </button>
    );
  }
  return (
    <aside className="drail" aria-label="打开的课件">
      <header>
        <Layers size={14} /><span>打开的课件</span><b className="num">{list.length}</b>
        <button onClick={() => setOpen(false)} data-tip="收起" aria-label="收起切换栏"><ChevronLeft size={15} /></button>
      </header>
      <div className="drail-list">
        {list.map((w) => {
          const cur = w.id === pgmMat.id;
          const state = cur ? '正在看' : w.id === BASE ? '垫底' : w.mode === 'min' ? '已收起' : w.mode === 'normal' ? '窗口' : '';
          return (
            <div key={w.id} className={'drail-it' + (cur ? ' cur' : '') + (w.mode === 'min' ? ' min' : '')}>
              <button className="drail-go" disabled={!canArrange && !cur} onClick={() => st().focusWin(w.id)} data-tip={cur ? '这一项正在显示' : '切到这一项（回到上次那页）'}>
                <DeskThumb w={w} />
                <span className="drail-txt">
                  <b title={w.mat.title}>{w.mat.title}</b>
                  <small><span className="num">{pageLabel(w.mat, w.view)}</span>{state && <i>{state}</i>}</small>
                </span>
              </button>
              {canArrange && w.id !== BASE && <button className="drail-x" onClick={() => st().closeWin(w.id)} data-tip="关闭" aria-label={'关闭 ' + w.mat.title}><X size={13} /></button>}
            </div>
          );
        })}
      </div>
      {canArrange && (
        <footer>
          {ROLE !== 'student' && <button onClick={() => st().newBoard()} data-tip="再开一块空白黑板"><Plus size={13} />新黑板</button>}
          {ROLE !== 'student' && <button onClick={() => st().toBoard(true)} data-tip="长黑板：回到上次那块（板书都还在），没有就新开一块；已经在长黑板上再点一次是新开一块"><ScrollText size={13} />长黑板</button>}
          <button disabled={docs < 2} onClick={() => st().tileWins()} data-tip={docs < 2 ? '打开两个以上课件后可以并排' : '当前课件和最近用过的课件并排摆开（最多 4 个）'}><Columns2 size={13} />并排</button>
          {ROLE === 'teacher' && <button onClick={() => { const s = st(); void clearClass({ archiveTo: s.classOf || s.studentId }); }} data-tip="换下一位学生前用：关掉所有课件和多开的黑板，黑板擦干净；写过的板书先存成 PDF 放到学生名下。可以撤销"><Eraser size={13} />清空</button>}
          {pgmMat.id !== BASE && <button onClick={() => st().setWin(pgmMat.id, { mode: (desk.find((w) => w.id === pgmMat.id)?.mode === 'normal' ? 'max' : 'normal') })} data-tip="当前课件在「占满画面」和「浮动窗口」之间切换"><AppWindow size={13} />{desk.find((w) => w.id === pgmMat.id)?.mode === 'normal' ? '占满' : '窗口'}</button>}
        </footer>
      )}
    </aside>
  );
}

/** 翻到某一页：放大取景时回到这份课件默认的显示方式 */
export function goPage(i: number) {
  const st = useStore.getState(), m = st.pgmMat, v = st.pgm;
  const page = Math.max(0, Math.min(m.pages.length - 1, i));
  const fit = v.fit === 'region' ? defaultView(m).fit : v.fit;
  st.setShared({ pgm: { ...v, page, slide: 0, fit, region: undefined }, selectedInk: null });
}

export function PagePanel({ canPage }: { canPage: boolean }) {
  const pgm = useStore((s) => s.pgm);
  const mat = useStore((s) => s.pgmMat);
  const revealed = useStore((s) => s.revealed);
  const guard = useStore((s) => s.answerGuard !== false);
  const [open, setOpen] = useOpen('cs.desk.pages', false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) list.current?.querySelector('.pthumb.on')?.scrollIntoView({ block: 'nearest' }); }, [open, pgm.page]);
  if (mat.pages.length < 2) return null;
  if (!open) {
    return (
      <button className="dpages-tab" onClick={() => setOpen(true)} data-tip="页面缩略图 · 点开选页" aria-label="展开页面缩略图">
        <ChevronLeft size={12} />
        <GalleryVertical size={15} />
        <b className="num">{pgm.page + 1}</b>
      </button>
    );
  }
  return (
    <aside className="dpages" aria-label="页面缩略图">
      <header>
        <GalleryVertical size={14} /><span className="num">{pgm.page + 1} / {mat.pages.length}</span>
        <button onClick={() => setOpen(false)} data-tip="收起" aria-label="收起页面缩略图"><ChevronRight size={15} /></button>
      </header>
      <div className="dpages-list" ref={list}>
        {mat.pages.map((p, i) => {
          const hide = ROLE === 'student' && hiddenFromStudent(mat, i, revealed, guard);
          return <PageThumb key={mat.id + i} page={p} n={i + 1} width={112} active={i === pgm.page} hide={hide} mark={hide ? '答案' : undefined} onPick={() => canPage && goPage(i)} />;
        })}
      </div>
    </aside>
  );
}

/** 解析当前激活屏的课件与视图（单屏为 pgmMat/pgm，分屏按 activeSide 解析） */
function activePaneOf(st = useStore.getState()): { mat: Material; view: View; side: 'left' | 'right' } {
  const sv = st.splitView;
  if (sv && sv.activeSide === 'right') {
    const rMat = sv.kind === 'same' ? st.pgmMat : st.desk.find((w) => w.id === sv.rightId)?.mat;
    if (rMat) {
      const rView = sv.rightView ?? (sv.kind === 'same' ? st.pgm : st.desk.find((w) => w.id === sv.rightId)?.view) ?? defaultView(rMat);
      return { mat: rMat, view: rView, side: 'right' };
    }
  }
  return { mat: st.pgmMat, view: st.pgm, side: 'left' };
}

function updateActivePaneView(nextView: View) {
  const st = useStore.getState(), sv = st.splitView;
  if (sv && sv.activeSide === 'right') {
    const desk = sv.kind === 'same' ? undefined : st.desk.map((w) => (w.id === sv.rightId ? { ...w, view: nextView } : w));
    st.setShared({ ...(desk ? { desk } : {}), splitView: { ...sv, rightView: nextView } });
  } else {
    st.setShared({ pgm: nextView });
  }
}

/** 放大 / 缩小当前项（或分屏激活侧）：factor > 1 放大；cx, cy 是页面坐标（不给就以画面中心为准） */
export function zoomBy(factor: number, cx = -1, cy = -1) {
  const { mat: m, view: v } = activePaneOf();
  if (m.kind === 'html' || m.kind === 'sim' || m.kind === 'video' || m.kind === 'audio' || isLong(m)) return;
  const page = m.pages[Math.min(v.page, m.pages.length - 1)];
  if (!page) return;
  const r = zoomRegion(v, page, factor, curStageAspect(), cx, cy);
  updateActivePaneView(r ? { ...v, fit: 'region', region: r } : { ...v, fit: defaultView(m).fit, region: undefined });
}

export function resetZoom() {
  const { mat: m, view: v } = activePaneOf();
  if (v.fit === 'region') updateActivePaneView({ ...v, fit: defaultView(m).fit, region: undefined });
}

/** 左右分屏三合一快捷弹出面板（学生窗口右下角与教师端监看栏共用） */
export function SplitQuickMenu({ onClose, className = '' }: { onClose: () => void; className?: string }) {
  const splitView = useStore((s) => s.splitView);
  const pgmMat = useStore((s) => s.pgmMat);
  const desk = useStore((s) => s.desk);
  const recents = useStore((s) => s.recents);
  const [loadingDual, setLoadingDual] = useState(false);
  const st = () => useStore.getState();

  const otherDocsInDesk = desk.filter((w) => w.id !== pgmMat.id && w.mat.kind !== 'board');
  const lib = useLib.getState().lib;
  const fallbackRecentId = ROLE === 'teacher' ? recents.find((id) => id !== pgmMat.id && !!lib?.files.get(id)) : undefined;
  const canDual = otherDocsInDesk.length > 0 || desk.filter((w) => w.id !== pgmMat.id).length > 0 || !!fallbackRecentId;
  const canSame = !['html', 'sim', 'video', 'audio'].includes(pgmMat.kind) && !isLong(pgmMat);

  const pickDual = async () => {
    const cur = st();
    const hasInDesk = cur.desk.some((w) => w.id !== cur.pgmMat.id && w.mat.kind !== 'board');
    if (hasInDesk || ROLE !== 'teacher' || !fallbackRecentId) {
      cur.openSplit('dual');
      onClose();
      return;
    }
    const entry = useLib.getState().lib?.files.get(fallbackRecentId);
    if (!entry) { cur.openSplit('dual'); onClose(); return; }
    setLoadingDual(true);
    try {
      const mat = await prepareMaterial(entry);
      const now = st();
      if (!now.desk.some((w) => w.id === mat.id)) {
        const v = defaultView(mat);
        now.setShared({ desk: [...now.desk, { id: mat.id, mat, view: v, rect: cascade(now.desk), mode: 'max', z: topZ(now.desk) + 1, at: Date.now() }] });
      }
      st().openSplit('dual', mat.id);
      onClose();
    } catch { /* 准备失败保持现状 */ }
    finally { setLoadingDual(false); }
  };

  return (
    <div className={'split-pop ' + className} data-qa="split-menu" onPointerDown={(e) => e.stopPropagation()}>
      <button
        className={splitView?.kind === 'board' ? 'on' : ''}
        data-qa="split-mode-board"
        onClick={() => { if (splitView?.kind === 'board') st().closeSplit(); else st().openSplit('board'); onClose(); }}
      >
        <b>课件 + 黑板</b>
        <small>左题右板 · 讲大题推演</small>
      </button>
      <button
        className={splitView?.kind === 'dual' ? 'on' : ''}
        data-qa="split-mode-dual"
        disabled={!canDual || loadingDual}
        onClick={() => { if (splitView?.kind === 'dual') { st().closeSplit(); onClose(); } else void pickDual(); }}
        title={!canDual ? '请先打开第二份课件' : undefined}
      >
        <b>{loadingDual ? '正在加载第二课件…' : '双课件并排'}</b>
        <small>当前课件 + 最近另一课件</small>
      </button>
      <button
        className={splitView?.kind === 'same' ? 'on' : ''}
        data-qa="split-mode-same"
        disabled={!canSame}
        onClick={() => { if (splitView?.kind === 'same') st().closeSplit(); else st().openSplit('same'); onClose(); }}
        title={!canSame ? '当前课件类型不支持同文档双页分屏' : undefined}
      >
        <b>同课件双页</b>
        <small>同一文档左右独立翻页批注</small>
      </button>
      {splitView && (
        <div className="split-pop-foot">
          <button data-qa="split-menu-swap" onClick={() => { st().swapSplit(); onClose(); }}><ArrowLeftRight size={12} />左右互换</button>
          <button className="exit" data-qa="split-menu-exit" onClick={() => { st().closeSplit(); onClose(); }}><X size={12} />退出分屏</button>
        </div>
      )}
    </div>
  );
}

export function ZoomBar({ canPage }: { canPage: boolean }) {
  const pgm = useStore((s) => s.pgm);
  const pgmMat = useStore((s) => s.pgmMat);
  const splitView = useStore((s) => s.splitView);
  const desk = useStore((s) => s.desk);
  const cropActive = usePageCrop((s) => s.active);
  const [splitOpen, setSplitOpen] = useState(false);

  // 分屏模式下右下角页码/缩放跟随当前激活侧（左屏或右屏）
  const active = (() => {
    if (splitView && splitView.activeSide === 'right') {
      const rMat = splitView.kind === 'same' ? pgmMat : desk.find((w) => w.id === splitView.rightId)?.mat;
      if (rMat) {
        const rView = splitView.rightView ?? (splitView.kind === 'same' ? pgm : desk.find((w) => w.id === splitView.rightId)?.view) ?? defaultView(rMat);
        return { mat: rMat, view: rView, side: 'right' as const };
      }
    }
    return { mat: pgmMat, view: pgm, side: 'left' as const };
  })();

  const mat = active.mat, view = active.view;
  const long = isLong(mat);
  const zoomable = !(mat.kind === 'html' || mat.kind === 'sim' || mat.kind === 'video' || mat.kind === 'audio' || long);
  const zoomed = view.fit === 'region' && !!view.region;
  const pct = zoomed ? Math.round(100 / view.region![2]) : 100;
  const label = pageLabel(mat, view);
  const st = () => useStore.getState();
  const map = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!splitOpen) return;
    const close = (ev: PointerEvent) => { if (!wrapRef.current?.contains(ev.target as Node)) setSplitOpen(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [splitOpen]);

  const pan = (e: React.PointerEvent) => {
    const el = map.current, r = activePaneOf().view.region; if (!el || !r) return;
    e.preventDefault();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }
    const B = el.getBoundingClientRect();
    const to = (ev: { clientX: number; clientY: number }) => {
      const curV = activePaneOf().view, cur = curV.region; if (!cur) return;
      const cx = (ev.clientX - B.left) / B.width, cy = (ev.clientY - B.top) / B.height;
      updateActivePaneView({ ...curV, region: panRegion(cur, cx - cur[0] - cur[2] / 2, cy - cur[1] - cur[3] / 2) });
    };
    to(e);
    const target = e.currentTarget as HTMLElement;
    let t = 0;
    const move = (ev: PointerEvent) => { const now = performance.now(); if (now - t < 40) return; t = now; to(ev); };
    const up = (ev: PointerEvent) => { to(ev); target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); };
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', up);
  };
  if (!canPage && !label) return null;
  const page = mat.pages[Math.min(view.page, mat.pages.length - 1)];
  const ratio = page ? page.h / page.w : 9 / 16;
  const stepDir = (dir: 1 | -1) => {
    const cur = st();
    if (cur.splitView) cur.stepSplitSide(cur.splitView.activeSide, dir);
    else cur.setShared({ pgm: stepView(cur.pgmMat, cur.pgm, dir), selectedInk: null });
  };

  return (
    <div className="dzoom" ref={wrapRef}>
      {splitOpen && canPage && <SplitQuickMenu onClose={() => setSplitOpen(false)} />}
      {zoomed && canPage && (
        <div className="dzoom-map" ref={map} style={{ height: Math.min(110, 120 * ratio) }} onPointerDown={pan} data-tip="拖动小框查看放大后的其它地方">
          <i style={{ left: view.region![0] * 100 + '%', top: view.region![1] * 100 + '%', width: view.region![2] * 100 + '%', height: Math.min(1, view.region![3]) * 100 + '%' }} />
        </div>
      )}
      <div className="dzoom-row">
        {label && long && <>
          {canPage && <button onClick={() => seekLong(0)} data-tip="回到顶部" aria-label="回到顶部"><ArrowUpToLine size={15} /></button>}
          {canPage && <button onClick={() => stepDir(-1)} data-tip="往上半屏　↑ / PageUp / 滚轮" aria-label="往上半屏"><ChevronUp size={16} /></button>}
          <b className="num">{label}</b>
          {canPage && <button onClick={() => stepDir(1)} data-tip="往下半屏　↓ / PageDown / 滚轮" aria-label="往下半屏"><ChevronDown size={16} /></button>}
          {canPage && <button onClick={seekLastInk} data-tip="跳到最后写的地方" aria-label="跳到最后写的地方"><ArrowDownToLine size={15} /></button>}
        </>}
        {label && !long && <>
          {canPage && <button onClick={() => stepDir(-1)} data-tip="上一页　← / PageUp" aria-label="上一页"><ChevronLeft size={16} /></button>}
          <b className="num">{label}</b>
          {canPage && <button onClick={() => stepDir(1)} data-tip="下一页　→ / PageDown" aria-label="下一页"><ChevronRight size={16} /></button>}
          {canPage && !splitView && <StepToggle className="dzoom-steps" />}
        </>}
        {canPage && zoomable && <>
          {label && <span className="dzoom-sep" />}
          <button onClick={() => zoomBy(1 / 1.4)} disabled={!zoomed} data-tip="缩小　Ctrl + 滚轮" aria-label="缩小"><ZoomOut size={15} /></button>
          <button className="dzoom-pct num" onClick={resetZoom} disabled={!zoomed} data-tip={zoomed ? '回到整页' : '当前是整页'}>{zoomed ? pct + '%' : <Scan size={14} />}</button>
          <button onClick={() => zoomBy(1.4)} data-tip="放大　Ctrl + 滚轮；放大后滚轮可以平移" aria-label="放大"><ZoomIn size={15} /></button>
        </>}
        {canPage && <>
          {(label || zoomable) && <span className="dzoom-sep" />}
          {canPasteDirectly(mat.kind) && (
            <button
              className={cropActive ? 'on' : ''}
              data-qa="page-crop-btn"
              onClick={() => { try { togglePageCrop(); } catch { /* 锁定时忽略 */ } }}
              data-tip="页内框选复制图块 (Ctrl+Shift+C) · 不闪屏裁切当前页区域，翻页后按 Ctrl+V 贴上"
              aria-label="框选复制图块"
            >
              <Scissors size={14} />
            </button>
          )}
          <button
            className={splitView || splitOpen ? 'on' : ''}
            data-qa="split-toggle-btn"
            onClick={() => setSplitOpen((o) => !o)}
            data-tip="左右分屏：课件+黑板 / 双课件并排 / 同课件双页对照"
            aria-label="左右分屏"
          >
            <Columns2 size={15} />
          </button>
        </>}
      </div>
    </div>
  );
}

/** 滚轮：Ctrl + 滚轮以鼠标处为中心放大缩小；已放大时普通滚轮平移 */
export function deskWheel(e: React.WheelEvent) {
  const { mat: m, view: v } = activePaneOf();
  if (!useStore.getState().splitView && longWheel(e)) return;
  const stage = (e.currentTarget as HTMLElement).querySelector('.page') as HTMLElement | null;
  if (e.ctrlKey) {
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    const cx = (e.clientX - r.left) / r.width, cy = (e.clientY - r.top) / r.height;
    zoomBy(e.deltaY < 0 ? 1.25 : 1 / 1.25, Math.min(1, Math.max(0, cx)), Math.min(1, Math.max(0, cy)));
    return;
  }
  if (v.fit === 'region' && v.region && m.kind !== 'html') {
    const k = 0.0009 * v.region[2];
    updateActivePaneView({ ...v, region: panRegion(v.region, (e.shiftKey ? e.deltaY : e.deltaX) * k, (e.shiftKey ? 0 : e.deltaY) * k) });
  }
}

