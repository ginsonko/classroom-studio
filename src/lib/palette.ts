// ── 色板：语义色名，按黑板皮肤自动适配 ─────────────────────
export type BoardSkin = 'white' | 'ivory' | 'wheat' | 'bean' | 'chalk' | 'slate' | 'space' | 'night' | 'sepia';

// 前 6 色的 id 是老课件、插件和 AI 画图在用的，不能改名；1.9.0 起末尾补 4 色。
// light 用在浅色黑板 / 课件页面上（压暗、加饱和，白底上也看得清），dark 用在深色黑板上（提亮、偏粉笔色）。
export const PEN_COLORS: { id: string; name: string; light: string; dark: string }[] = [
  { id: 'ink', name: '墨', light: '#1b1d22', dark: '#f4f2ea' },
  { id: 'red', name: '红', light: '#e0352b', dark: '#ff7a6e' },
  { id: 'blue', name: '蓝', light: '#1f5fd1', dark: '#7fb2ff' },
  { id: 'green', name: '绿', light: '#178a4c', dark: '#7be0a6' },
  { id: 'orange', name: '橙', light: '#e07a12', dark: '#ffbf66' },
  { id: 'violet', name: '紫', light: '#7a3fd1', dark: '#c9a6ff' },
  // 湖青和 AI 笔迹的青绿（#0f8f9c）、蓝色都拉开色相；亮黄在白底上压成金黄，否则看不清
  { id: 'cyan', name: '湖青', light: '#0592c2', dark: '#5fdcff' },
  { id: 'yellow', name: '亮黄', light: '#c48a00', dark: '#ffe14d' },
  // 玫粉偏红，和学生笔迹的品红（#d61f8c）区分开
  { id: 'pink', name: '玫粉', light: '#e0436f', dark: '#ff9cbc' },
  { id: 'gray', name: '灰', light: '#6b7280', dark: '#b9bfca' },
];
export const STUDENT_COLOR = { light: '#d61f8c', dark: '#ff7ac8' };
export const DARK_BOARDS: BoardSkin[] = ['chalk', 'slate', 'space', 'night'];

export function resolveColor(c: string, boardSkin: BoardSkin, onPage: boolean) {
  const dark = !onPage && DARK_BOARDS.includes(boardSkin);
  if (c === 'student') return dark ? STUDENT_COLOR.dark : STUDENT_COLOR.light;
  if (c === 'ai') return dark ? '#7fe3ef' : '#0f8f9c';
  const p = PEN_COLORS.find((x) => x.id === c);
  if (p) return dark ? p.dark : p.light;
  return c;
}

// ── 自定义颜色：#rrggbb 原样存进笔迹，不随黑板皮肤变色；本机记住最近用过的 4 个 ──
export const CUSTOM_COLOR_KEY = 'cs.ink.customColors';
export const CUSTOM_COLOR_MAX = 4;

/** 把 #abc / abcdef / #ABCDEF 统一成小写 #rrggbb；不是合法十六进制色就返回 null */
export function normalizeHex(v: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return '#' + h.toLowerCase();
}

/** 最近用过的自定义色：新的放最前、去重、最多 4 个 */
export function pushRecentColor(list: string[], hex: string): string[] {
  const h = normalizeHex(hex);
  if (!h) return list.slice(0, CUSTOM_COLOR_MAX);
  return [h, ...list.filter((x) => x !== h)].slice(0, CUSTOM_COLOR_MAX);
}

const storage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

export function loadCustomColors(): string[] {
  try {
    const raw = JSON.parse(storage()?.getItem(CUSTOM_COLOR_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.map((x) => (typeof x === 'string' ? normalizeHex(x) : null)).filter((x): x is string => !!x).slice(0, CUSTOM_COLOR_MAX) : [];
  } catch { return []; }
}

export function rememberCustomColor(hex: string): string[] {
  const next = pushRecentColor(loadCustomColors(), hex);
  try { storage()?.setItem(CUSTOM_COLOR_KEY, JSON.stringify(next)); } catch { /* 隐私模式等写不进去时只在本次生效 */ }
  return next;
}
