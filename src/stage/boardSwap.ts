// 「课件 ↔ 黑板」一键互切：浮层上的常驻按钮、学生窗口 / 浮层的 Alt+B 共用。
// 拿着笔写板书时不用先切回鼠标、也不用去左边的切换栏里找。
import { useStore } from '../lib/store';
import { swapTarget } from '../lib/desk';

/** 切过去，返回去了哪边；当前在黑板又没有打开任何课件时返回 null（什么也不做） */
export function swapBoardDoc(): 'doc' | 'board' | null {
  const st = useStore.getState();
  // 左右分屏协同：若当前正是「课件 + 黑板」分屏，一键互切直接切换当前聚焦侧，不必退出分屏
  if (st.splitView) {
    if (st.splitView.kind === 'board') {
      const nextSide = st.splitView.activeSide === 'left' ? 'right' : 'left';
      st.setSplitActive(nextSide);
      const rightMat = st.desk.find((w) => w.id === st.splitView!.rightId)?.mat;
      const targetMat = nextSide === 'right' ? rightMat : st.pgmMat;
      return targetMat?.kind === 'board' ? 'board' : 'doc';
    }
    st.closeSplit();
  }
  const cur = useStore.getState();
  const t = swapTarget(cur.desk ?? [], cur.pgmMat);
  if (!t) return null;
  cur.focusWin(t.id);
  return t.to;
}

/** Alt+B（用 code 判断：按住 Alt 时部分输入法 / 键盘布局 key 不是 b） */
export const isSwapKey = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; code?: string; key: string }) =>
  e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyB' || e.key.toLowerCase() === 'b');
