import { useCallback, useEffect, useState } from 'react';
import { inkKey, stepView, useStore } from '../lib/store';
import type { Tool } from '../lib/types';
import { Desk } from '../stage/Desk';
import { DeskRail, PagePanel, ZoomBar, deskWheel, resetZoom, zoomBy } from '../stage/DeskControls';
import { pageLabel } from '../lib/desk';
import { useToolKeys } from '../ui/ToolPalette';
import { isSwapKey, swapBoardDoc } from '../stage/boardSwap';
import { StudentBar } from './StudentBar';
import { ClassCorner } from './ClassCorner';
import { warm } from '../doc/webKeep';
import { canPasteDirectly, dropToBoard, droppedImages, installPaste, resolveActivePageTarget, usePageCrop } from '../ink/pasteImage';

/**
 * 学生窗口：腾讯会议只共享这个窗口。
 * 老师用手写笔直接在这里全屏书写；老师浮层在正式版是独立的防截屏窗口。
 * 画面是一张「桌面」：黑板垫底，课件可以占满或浮成窗口；左边切换栏、右边页面缩略图、右下角翻页和放大。
 */
export function StudentApp() {
  const pgm = useStore((s) => s.pgm);
  const mat = useStore((s) => s.pgmMat);
  const splitView = useStore((s) => s.splitView);
  const eye = useStore((s) => s.eyeCare);
  const takeAt = useStore((s) => s.takeAt);
  const studentTools = useStore((s) => s.studentTools);
  const tool = useStore((s) => s.tool);
  const color = useStore((s) => s.color);
  const size = useStore((s) => s.size);
  const set = useStore((s) => s.set);
  const who = useStore(s=>s.drawAuthor);
  const [sTool, setSTool] = useState<Tool>('pen');
  const [sSize, setSSize] = useState(3.5);
  const [flash, setFlash] = useState(false);

  const [msg, setMsg] = useState(''), [over, setOver] = useState(false);
  const cropNotice = usePageCrop((s) => s.notice);
  const say = useCallback((m: string) => { setMsg(m); window.setTimeout(() => setMsg((cur) => (cur === m ? '' : cur)), 6000); }, []);
  useEffect(() => { document.title = '课堂展示 · 请共享这个窗口'; }, []);
  // 学生窗口里 Ctrl+V 也能把截图贴到黑板（老师拿着笔、或学生工具开放时；锁定时给出提示）
  useEffect(() => installPaste(() => true, (m) => say('贴图失败：' + m)), [say]);
  const warmList = useStore((s) => s.warm);
  useEffect(() => { warm(warmList ?? []); }, [warmList]);
  useEffect(() => {
    if (!takeAt) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 700);
    return () => clearTimeout(t);
  }, [takeAt]);

  const teacherTool=useCallback((t:Tool)=>{if(useStore.getState().drawAuthor==='teacher')set({tool:t});},[set]);
  useToolKeys(teacherTool);

  // 老师在写，或者学生工具开放时，都可以翻页、放大、切换窗口（老师锁定后学生只能看）
  const canDrive = who === 'teacher' || studentTools === 'open';

  // 翻页笔 / 方向键；Ctrl + = / - / 0 放大、缩小、整页
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea,[contenteditable]')) return;
      const st = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      // Alt+B：课件 ↔ 黑板互切（拿着笔也能一键切，不用找左边的切换栏）
      if (canDrive && isSwapKey(e)) { e.preventDefault(); swapBoardDoc(); return; }
      if (canDrive && !mod && ['ArrowRight', 'PageDown', 'ArrowDown'].includes(e.key)) {
        if (st.splitView) st.stepSplitSide(st.splitView.activeSide, 1);
        else st.setShared({ pgm: stepView(st.pgmMat, st.pgm, 1), selectedInk: null });
      }
      if (canDrive && !mod && ['ArrowLeft', 'PageUp', 'ArrowUp'].includes(e.key)) {
        if (st.splitView) st.stepSplitSide(st.splitView.activeSide, -1);
        else st.setShared({ pgm: stepView(st.pgmMat, st.pgm, -1), selectedInk: null });
      }
      if (canDrive && mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.4); }
      if (canDrive && mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.4); }
      if (canDrive && mod && e.key === '0') { e.preventDefault(); resetZoom(); }
      if (mod && e.key === 'z') {
        const tgt = resolveActivePageTarget();
        st.undo(inkKey(tgt.mat.id, tgt.view.page), who);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [who, canDrive]);

  const studentLocked = studentTools !== 'open' || who !== 'student';
  const activeTool = who === 'teacher' ? tool : studentLocked ? 'pointer' : sTool;

  return (
    <div className={'sw' + (flash ? ' take' : '')}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }}
      onDragLeave={(e) => { if (!(e.currentTarget as Node).contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault(); setOver(false);
        const imgs = droppedImages(e.dataTransfer);
        if (!imgs.length) { say('只能把图片拖到当前页面（png、jpg 等）'); return; }
        void dropToBoard(imgs).catch((err) => say('贴图失败：' + (err as Error).message));
      }}>
      <div className="sw-stage" style={eye ? { filter: `sepia(${eye * 0.45}) saturate(${1 - eye * 0.25}) brightness(${1 - eye * 0.14})` } : undefined}>
        <Desk
          author={who}
          tool={activeTool}
          color={who === 'teacher' ? color : 'student'}
          size={who === 'teacher' ? size : sSize}
          canArrange={canDrive}
          onWheel={canDrive ? deskWheel : undefined}
        />
      </div>

      {studentTools !== 'hidden' && <DeskRail canArrange={canDrive} />}
      {studentTools !== 'hidden' && <PagePanel canPage={canDrive} />}

      {studentTools !== 'hidden' && (
        <StudentBar locked={studentTools !== 'open'} writing={who === 'student'} tool={sTool} size={sSize} onTool={setSTool} onSize={setSSize} />
      )}

      {/* 立体演示自带标题和底部字幕，左右分屏时两侧顶部微栏已标明课件名，隐藏底部标题免被分割线劈开 */}
      {!mat.s3d && !splitView && <div className={'sw-foot' + (studentTools !== 'hidden' ? ' center' : '')}>
        <span>{mat.title}</span>
        {studentTools === 'hidden' && <b className="num">{pageLabel(mat, pgm)}</b>}
      </div>}
      {studentTools !== 'hidden' && <ZoomBar canPage={canDrive} />}
      <ClassCorner />
      {over && <div className="sw-drop">{canPasteDirectly(mat.kind) ? '松手把图片贴到当前页' : '松手切到黑板并贴图'}</div>}
      {(msg || cropNotice) && <div className="sw-msg" role="status">{msg || cropNotice}</div>}
    </div>
  );
}
