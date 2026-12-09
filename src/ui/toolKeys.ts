// 工具快捷键里需要「记住上一支笔」的部分（纯函数，便于测试）。
// 很多手写笔的侧键 / 笔尾在驱动里被映射成键盘 E：以前按 E 只能切到橡皮、再按还是橡皮，切不回去。
import type { Tool } from '../lib/types';

/** 算「绘图工具」的：按 E 切到橡皮后再按 E / B 回到的就是其中最后用过的那个 */
export const DRAW_TOOLS: Tool[] = ['pen', 'marker', 'highlighter', 'line', 'arrow', 'darrow', 'curve', 'dashed', 'rect', 'ellipse', 'triangle', 'force', 'axes', 'poly', 'text'];
export const isDrawTool = (t: Tool | string | undefined): t is Tool => !!t && (DRAW_TOOLS as string[]).includes(t);

/**
 * E：不是橡皮 → 橡皮；已经是橡皮 → 回到上次的绘图工具（默认钢笔）。
 * B：一键回笔（回到上次的绘图工具）。其它键返回 null，交给普通的单键映射。
 */
/** 硬件橡皮：笔尾按下报 button 5，部分驱动只在 buttons 里置第 32 位（侧键当橡皮时也是这样） */
export const isPenEraser = (e: { button: number; buttons: number }) => e.button === 5 || (e.buttons & 32) !== 0;

export function toggleToolForKey(key: string, current: Tool, lastDraw: Tool | null | undefined): Tool | null {
  const back = isDrawTool(lastDraw ?? undefined) ? lastDraw! : 'pen';
  const k = key.toLowerCase();
  if (k === 'e') return current === 'eraser' ? back : 'eraser';
  if (k === 'b') return back;
  return null;
}
