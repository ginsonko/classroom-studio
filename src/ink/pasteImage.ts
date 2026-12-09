// 把截图 / 图片贴到当前课件页（黑板 / PDF / Word / PPT / 图片）或黑板上：作为可拖动、缩放的贴图，周围和图上照样能写字；
// 同时支持页内无闪框选复制图块（Ctrl+Shift+C 或剪刀按钮）：拉框裁切当前页区域写入粘贴槽与系统剪贴板，翻页后 Ctrl+V 无缝贴上。
import { create } from 'zustand';
import { host } from '../lib/host';
import { DARK_BOARDS, inkKey, resolveColor, useStore } from '../lib/store';
import { BASE } from '../lib/desk';
import type { Kind, Material, Stroke, View } from '../lib/types';
import { pageImage } from '../doc/pdf';
import { draw, type DrawCtx } from './draw';
import { boardImage } from './imgCache';
import { texMeasurer } from './texCache';
import { freshId } from './geometry';
import { placeImage } from './placeImage';
export { placeImage };
import { toast } from '../lib/toast';

const MAX_SIDE = 2560;

/** 允许直接在当前课件页贴图的 5 类课件；其余（video/audio/html/sim/flash 等）自动切回黑板并提示 */
export const DIRECT_PASTE_KINDS: Kind[] = ['board', 'pdf', 'word', 'slides', 'image'];
export function canPasteDirectly(kind: Kind): boolean {
  return DIRECT_PASTE_KINDS.includes(kind);
}

/** 页内无闪框选复制状态（以及进程内图片粘贴槽兜底） */
export const usePageCrop = create<{ active: boolean; notice: string }>(() => ({ active: false, notice: '' }));
let copiedClipSlot: { dataUrl: string; at: number } | null = null;
export const getCopiedClipSlot = () => copiedClipSlot;
export function clearCopiedClipSlot() { copiedClipSlot = null; }

let cropNoticeTimer: number | undefined;
function showCropNotice(msg: string) {
  clearTimeout(cropNoticeTimer);
  usePageCrop.setState({ notice: msg });
  cropNoticeTimer = window.setTimeout(() => {
    usePageCrop.setState((s) => (s.notice === msg ? { notice: '' } : s));
  }, 4500);
}

export function togglePageCrop(force?: boolean) {
  assertCanPaste();
  const next = force ?? !usePageCrop.getState().active;
  usePageCrop.setState({ active: next });
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode().catch(() => { throw new Error('这张图片打不开，换一张试试'); });
  return img;
}

/** 太大的图缩到 2560 像素以内，统一存成 PNG 文件（学生窗口按地址加载，不在同步消息里传大数据） */
async function storeImage(img: HTMLImageElement, trim = false): Promise<{ url: string; w: number; h: number; lineArt?: boolean }> {
  let lineArt = false;
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  let w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  let canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  try {
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    if (trim) {
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, w, h), box = opaqueBox(pixels);
      lineArt = isLineArt(pixels);
      if (box && (box.w < w || box.h < h)) {
        const cut = document.createElement('canvas'); cut.width = box.w; cut.height = box.h;
        cut.getContext('2d')!.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
        canvas.width = 0; canvas.height = 0; canvas = cut; w = box.w; h = box.h;
      }
    }
    const data = canvas.toDataURL('image/png');
    if (!host.electron) return { url: data, w, h, lineArt };
    const saved = await host.call<string>('saveImage', data);
    return { url: host.fileUrl(saved), w, h, lineArt };
  } finally { canvas.width = 0; canvas.height = 0; }
}

/** 透明底上的深色单色线稿（插件画的几何图形）：不透明像素几乎都是深灰 / 黑、不带颜色 */
export function isLineArt(d: { data: Uint8ClampedArray }): boolean {
  const p = d.data;
  let solid = 0, odd = 0, clear = 0;
  for (let i = 0; i < p.length; i += 16) {
    if (p[i + 3] <= 8) { clear++; continue; }
    solid++;
    const mx = Math.max(p[i], p[i + 1], p[i + 2]), mn = Math.min(p[i], p[i + 1], p[i + 2]);
    if (mx - mn > 40 || mx > 140) odd++;
  }
  return solid > 0 && clear > solid && odd / solid < .04;
}

/** 不透明像素的外接框（四周留 2% 边，免得线条贴边被裁掉）；全透明返回 null */
export function opaqueBox(d: { data: Uint8ClampedArray; width: number; height: number }): { x: number; y: number; w: number; h: number } | null {
  const { data, width: W, height: H } = d;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * .02) + 2;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}


function assertCanPaste() {
  const st = useStore.getState();
  if (host.role === 'student' && st.drawAuthor === 'student' && st.studentTools !== 'open') throw new Error('老师锁定了学生工具，现在不能贴图');
}

/** 解析当前实际贴图/框选目标（兼容左右分屏激活侧） */
export function resolveActivePageTarget(): { mat: Material; view: View; side: 'left' | 'right' } {
  const st = useStore.getState();
  const sv = st.splitView;
  if (sv && sv.activeSide === 'right') {
    if (sv.kind === 'same') {
      return { mat: st.pgmMat, view: sv.rightView ?? st.pgm, side: 'right' };
    }
    if (sv.rightId) {
      const rMat = sv.rightId === st.pgmMat.id ? st.pgmMat : st.desk.find((w) => w.id === sv.rightId)?.mat;
      const rView = sv.rightView ?? (sv.rightId === st.pgmMat.id ? st.pgm : st.desk.find((w) => w.id === sv.rightId)?.view);
      if (rMat && rView) return { mat: rMat, view: rView, side: 'right' };
    }
  }
  return { mat: st.pgmMat, view: st.pgm, side: 'left' };
}

/**
 * 贴图到当前页（黑板 / PDF / Word / PPT / 图片直接贴在当前页 inkKey(mat.id, page)；
 * 仅在 video / audio / html / sim / flash 等无法落笔书写页切回黑板并提示）。
 */
export async function pasteToBoard(src: Blob | string, o: { note?: string; trim?: boolean; tint?: boolean } = {}): Promise<string> {
  // 学生窗口：谁拿着笔，贴图就算谁的（学生书写时贴的图学生自己能挪、能删）
  const author = host.role === 'student' ? useStore.getState().drawAuthor : 'teacher';
  assertCanPaste();
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  let stored: Awaited<ReturnType<typeof storeImage>>;
  try { stored = await storeImage(await loadImage(url), o.trim); } finally { if (typeof src !== 'string') URL.revokeObjectURL(url); }

  let target = resolveActivePageTarget();
  let switchedToBoard = false;
  if (!canPasteDirectly(target.mat.kind)) {
    const st = useStore.getState();
    if (st.splitView) st.setShared({ splitView: null });
    st.focusWin(BASE);
    switchedToBoard = true;
    target = { mat: useStore.getState().pgmMat, view: useStore.getState().pgm, side: 'left' };
  }

  const { mat, view } = target;
  const pageIdx = Math.max(0, Math.min(view.page, mat.pages.length - 1));
  const page = mat.pages[pageIdx] ?? mat.pages[0] ?? { w: 1600, h: 900 };
  const ratio = page.h / page.w, key = inkKey(mat.id, pageIdx);
  const [x0, y0, x1, y1] = placeImage(stored.w / stored.h, ratio, view, useStore.getState().ink[key] ?? []);
  const stroke: Stroke = { id: freshId(), tool: 'image', color: 'ink', size: 1, pts: [x0, y0, .5, x1, y1, .5], img: stored.url, author, layer: 'public', ...(o.tint && stored.lineArt ? { tint: true } : {}) };
  useStore.getState().addStroke(key, stroke);

  const msg = o.note ?? (switchedToBoard
    ? '当前课件不支持直接贴图，已自动切到黑板并贴上图片'
    : mat.kind === 'board'
      ? '图片已贴到黑板，周围和图上都能直接写字'
      : '图片已贴到当前课件页，可拖动缩放，图上也能直接写字');
  if (host.role === 'teacher') {
    toast(msg, { action: { label: '挪位置 / 调大小', run: () => useStore.getState().setShared({ tool: 'select', selectedInk: { key, ids: [stroke.id] } }) } });
  } else if (switchedToBoard) {
    showCropNotice(msg);
  }
  return stroke.id;
}

/**
 * 页内无闪框选复制图块：将指定课件页归一化区域 [nx, ny, nw, nh]（相对页面宽高 0~1）高清合成为 PNG，
 * 自动写入进程内图片粘贴槽与系统剪贴板，翻到任意目标页按 Ctrl+V 即可直接贴上。
 */
export async function cropPageRegion(mat: Material, view: View, normRect: [number, number, number, number]): Promise<string> {
  assertCanPaste();
  if (!canPasteDirectly(mat.kind)) throw new Error('当前课件不支持页内框选复制图块');
  const nx = Math.max(0, Math.min(0.98, normRect[0]));
  const ny = Math.max(0, Math.min(0.98, normRect[1]));
  const nw = Math.max(0.01, Math.min(1 - nx, normRect[2]));
  const nh = Math.max(0.01, Math.min(1 - ny, normRect[3]));

  const pageIdx = Math.max(0, Math.min(view.page, mat.pages.length - 1));
  const page = mat.pages[pageIdx] ?? mat.pages[0] ?? { w: 1600, h: 900 };
  const ratio = page.w > 0 ? page.h / page.w : 9 / 16;

  // 根据选区占比自动放大基准采样宽度，保证小图块裁切依然清晰锐利
  const baseW = Math.min(3200, Math.max(1600, Math.round(1600 / Math.max(0.25, nw))));
  let outW = Math.max(8, Math.round(baseW * nw));
  let outH = Math.max(8, Math.round(baseW * ratio * nh));
  if (Math.max(outW, outH) > MAX_SIDE) {
    const k = MAX_SIDE / Math.max(outW, outH);
    outW = Math.max(8, Math.round(outW * k));
    outH = Math.max(8, Math.round(outH * k));
  }

  const virtW = outW / nw;
  const virtH = outH / nh;
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;

  try {
    const st = useStore.getState();
    if (mat.kind === 'board') {
      const dark = DARK_BOARDS.includes(st.boardSkin);
      let paper = dark ? '#172822' : '#fbf7ee';
      try {
        const probe = document.querySelector<HTMLElement>('[data-board]');
        const cssPaper = probe ? getComputedStyle(probe).getPropertyValue('--paper').trim() : '';
        if (cssPaper) paper = cssPaper;
      } catch { /* 忽略样式探测异常 */ }
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, outW, outH);
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      if (page.doc || page.src) {
        const srcImg = await pageImage(page, Math.round(Math.min(3200, virtW)));
        ctx.drawImage(
          srcImg,
          nx * srcImg.naturalWidth,
          ny * srcImg.naturalHeight,
          nw * srcImg.naturalWidth,
          nh * srcImg.naturalHeight,
          0,
          0,
          outW,
          outH,
        );
      }
    }

    // 叠加该页已有的公开板书批注与贴图（坐标按页宽归一化）
    const strokes = (st.ink[inkKey(mat.id, pageIdx)] ?? []).filter((s) => s.layer !== 'private');
    if (strokes.length) {
      const texStrokes = strokes.filter((s) => s.tex);
      if (texStrokes.length) { const m = await texMeasurer(); for (const s of texStrokes) m(s.tex!); }
      const imgUrls = [...new Set(strokes.filter((s) => s.tool === 'image' && s.img).map((s) => s.img!))];
      const t0 = performance.now();
      while (imgUrls.some((u) => boardImage(u) === undefined) && performance.now() - t0 < 2500) {
        await new Promise((r) => setTimeout(r, 40));
      }
      const onPage = mat.kind !== 'board';
      const dark = !onPage && DARK_BOARDS.includes(st.boardSkin);
      ctx.save();
      ctx.setTransform(virtW, 0, 0, virtH / ratio, -nx * virtW, -ny * virtH);
      const d: DrawCtx = { ctx, scale: virtW, dark, color: (id) => resolveColor(id, st.boardSkin, onPage) };
      for (const s of strokes) if (s.tool === 'image') draw(d, s);
      for (const s of strokes) if (s.tool !== 'image') draw(d, s);
      ctx.restore();
    }

    const dataUrl = canvas.toDataURL('image/png');
    copiedClipSlot = { dataUrl, at: Date.now() };
    if (host.electron) {
      await host.call('writeClipboardImage', dataUrl).catch(() => {});
    } else if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).catch(() => {});
    }
    const tip = '已复制选区图块，翻到目标页按 Ctrl+V 即可贴上';
    if (host.role === 'teacher') {
      toast(tip, { action: { label: '贴到当前页', run: () => { void pasteToBoard(dataUrl); } } });
    } else {
      showCropNotice(tip);
    }
    return dataUrl;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** 框选屏幕上任意区域，贴到当前课件页或黑板。取消时返回 null */
export async function snipToBoard(): Promise<string | null> {
  if (!host.electron) throw new Error('截屏只能在桌面版里用');
  const file = await host.call<string | null>('screenSnip');
  return file ? pasteToBoard(host.fileUrl(file)) : null;
}

/** 从粘贴事件里拿图片（微信 / QQ 截图、浏览器里复制的图片） */
export function clipboardImage(e: ClipboardEvent): Blob | null {
  const items = [...(e.clipboardData?.items ?? [])];
  const it = items.find((x) => x.kind === 'file' && /^image\//.test(x.type));
  return it?.getAsFile() ?? null;
}

const NO_IMAGE = '剪贴板里没有图片。微信 / QQ 里请先点开图片，右键「复制」后再按 Ctrl+V；也可以用 Ctrl+Shift+C 框选当前页图块';

/** 窗口级 Ctrl+V 贴图 + Ctrl+Shift+C 页内无闪框选复制图块 */
export function installPaste(enabled: () => boolean, onError: (msg: string) => void) {
  const handler = (e: ClipboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (e.defaultPrevented || el?.closest?.('input,textarea,[contenteditable],select')) return;
    if (!enabled()) return;
    const blob = clipboardImage(e) ?? [...(e.clipboardData?.files ?? [])].find((f) => /^image\//.test(f.type) || IMAGE_NAME.test(f.name)) ?? null;
    // 只复制了文字：不当成贴图
    const text = e.clipboardData?.getData('text/plain')?.trim() ?? '';
    if (!blob && text && !IMAGE_NAME.test(text)) return;
    e.preventDefault();
    const run = async () => {
      assertCanPaste();
      if (blob) return pasteToBoard(blob);
      // 微信 / QQ 复制的图片常常是「文件」，网页事件里拿不到：先让主进程从系统剪贴板读，再回退进程内框选粘贴槽
      if (host.electron) {
        const data = await host.call<string | null>('clipboardImage').catch(() => null);
        if (data) return pasteToBoard(data);
      }
      if (copiedClipSlot?.dataUrl) return pasteToBoard(copiedClipSlot.dataUrl);
      throw new Error(NO_IMAGE);
    };
    void run().catch((err) => onError((err as Error).message));
  };
  const keyHandler = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (e.defaultPrevented || el?.closest?.('input,textarea,[contenteditable],select')) return;
    if (e.key === 'Escape' && usePageCrop.getState().active) {
      e.preventDefault();
      usePageCrop.setState({ active: false });
      return;
    }
    if (!enabled()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
      e.preventDefault();
      try { togglePageCrop(); } catch (err) { onError((err as Error).message); }
    }
  };
  window.addEventListener('paste', handler);
  window.addEventListener('keydown', keyHandler);
  return () => {
    window.removeEventListener('paste', handler);
    window.removeEventListener('keydown', keyHandler);
  };
}

const IMAGE_NAME = /\.(png|jpe?g|bmp|gif|webp)$/i;
/** 拖进来的图片文件（从微信、QQ、资源管理器、浏览器拖） */
export function droppedImages(dt: DataTransfer | null): File[] {
  return [...(dt?.files ?? [])].filter((f) => /^image\//.test(f.type) || IMAGE_NAME.test(f.name)).slice(0, 6);
}
/** 把拖进来的图片依次贴到黑板 */
export async function dropToBoard(files: File[]): Promise<void> {
  for (const f of files) {
    if (f.size > 30 * 1024 * 1024) throw new Error(`「${f.name}」太大了（超过 30 MB）`);
    await pasteToBoard(f);
  }
}
