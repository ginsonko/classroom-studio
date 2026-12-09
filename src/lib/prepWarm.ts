// 1.7.0 / 1.9.0 备课与常用课件空闲静默预缓存：
// 非上课时段（!isLive(recording)）低优（priority: 'low'）静默预缓存：近期备课、收藏夹、当前学生关联目录、最近打开的前 8 份 PPT/Word；
// 前台老师点击打开任意课件时（priority: 'high'）主进程自动插队优先执行；上课时自动暂停让路。
import { create } from 'zustand';
import { host } from './host';
import { isLive, useRecording } from './recording';
import { useStudy } from './studyStore';
import type { Prep } from './studyLogic';
import { normalizePath, onDocCached, type FolderNode } from './library';
import { useStore } from './store';
import { useLib } from './useLib';
import { needsConvert, prepPaths } from './prepRecord';
export { needsConvert, prepPaths };

const KEY = 'cs.prepWarm';
const load = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const save = (q: string[]) => { try { localStorage.setItem(KEY, JSON.stringify(q.slice(0, 200))); } catch { /* 存不下就算了 */ } };

/** 响应式缓存命中表：供资料库渲染已缓存小绿点微标与目录「提前缓存」进度展示 */
export const useDocCache = create<{ cached: Record<string, boolean>; warming: boolean; manualTotal: number; manualDone: number }>(() => ({
  cached: {},
  warming: false,
  manualTotal: 0,
  manualDone: 0,
}));

const checkedPaths = new Set<string>();
let checkQueue = new Set<string>();
let checkTimer: number | undefined;

export function markDocCached(path: string) {
  const k = normalizePath(path);
  if (!k) return;
  checkedPaths.add(k);
  useDocCache.setState((s) => (s.cached[k] ? s : { cached: { ...s.cached, [k]: true } }));
}

onDocCached(markDocCached);

/** 批量只读查询一批 PPT / Word 是否已命中本地转码缓存（自动去重与节流合并） */
export function checkCacheStatus(paths: string[], force = false) {
  if (!host.electron) return;
  for (const raw of paths) {
    if (!raw || !needsConvert(raw)) continue;
    const k = normalizePath(raw);
    if (!force && checkedPaths.has(k)) continue;
    checkQueue.add(k);
  }
  if (!checkQueue.size || checkTimer !== undefined) return;
  checkTimer = window.setTimeout(() => {
    checkTimer = undefined;
    const batch = [...checkQueue].slice(0, 400);
    for (const k of batch) { checkQueue.delete(k); checkedPaths.add(k); }
    if (checkQueue.size) checkCacheStatus([]);
    void host.call<Record<string, boolean>>('cacheStatus', batch).then((res) => {
      if (!res || typeof res !== 'object') return;
      useDocCache.setState((s) => {
        const next = { ...s.cached };
        let changed = false;
        for (const [p, ok] of Object.entries(res)) {
          const k = normalizePath(p);
          if (next[k] !== !!ok) { next[k] = !!ok; changed = true; }
        }
        return changed ? { cached: next } : s;
      });
    }).catch(() => {});
  }, 80);
}

let queue: string[] = [], running = false, started = false;
const done = new Set<string>();
const manualSet = new Set<string>();

/** 排进后台低优转码队列（已经转过 / 已经在排的跳过） */
export function warmPaths(paths: string[]) {
  if (!host.electron || host.role !== 'teacher') return;
  const cachedMap = useDocCache.getState().cached;
  const add = paths.map(normalizePath).filter((p) => needsConvert(p) && !done.has(p) && !cachedMap[p] && !queue.includes(p));
  if (!add.length) return;
  queue.push(...add); save(queue); void run();
}

/** 目录一键「提前缓存」：非上课时段立即将该目录下未缓存的 PPT / Word 插到后台预热队首逐个静默转码 */
export function warmFolder(paths: string[]): number {
  if (!host.electron || host.role !== 'teacher') return 0;
  if (isLive(useRecording.getState().status.phase)) return 0;
  const cachedMap = useDocCache.getState().cached;
  const targets = [...new Set(paths.map(normalizePath).filter((p) => needsConvert(p) && !cachedMap[p]))];
  if (!targets.length) return 0;
  for (const p of targets) manualSet.add(p);
  const rest = queue.filter((x) => !targets.includes(x));
  queue = [...targets, ...rest];
  save(queue);
  useDocCache.setState({ warming: true, manualTotal: targets.length, manualDone: 0 });
  void run();
  return targets.length;
}

export const warmPrep = (p: Pick<Prep, 'files' | 'materials' | 'courseware'>) => warmPaths(prepPaths(p));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 正在上课（开始、录像中、收尾）就停下让路 */
async function idle() { while (isLive(useRecording.getState().status.phase)) await sleep(10000); }

async function run() {
  if (running) return;
  running = true;
  useDocCache.setState({ warming: true });
  try {
    while (queue.length) {
      await idle();
      const p = queue[0];
      const isManual = manualSet.has(p);
      await sleep(host.test ? 30 : isManual ? 250 : 3500);
      await idle();
      try {
        // 先只读查一次缓存：已经命中就直接标绿点跳过，不白开 Office 进程
        const hit = await host.call<Record<string, boolean>>('cacheStatus', [p]).catch(() => ({} as Record<string, boolean>));
        if (hit && hit[p]) {
          done.add(p); markDocCached(p);
        } else {
          await host.call('assistant.grant', { path: p }).catch(() => {});
          await host.call('convert', { path: p, id: 'prep-warm', priority: 'low' });
          done.add(p); markDocCached(p);
        }
      } catch { /* 文件不在了、转不了：上课点的时候再报，这里不打扰老师 */ }
      if (isManual) {
        manualSet.delete(p);
        useDocCache.setState((s) => ({ manualDone: Math.min(s.manualTotal, s.manualDone + 1) }));
      }
      queue = queue.filter((x) => x !== p); save(queue);
    }
  } finally {
    running = false;
    manualSet.clear();
    useDocCache.setState({ warming: false, manualTotal: 0, manualDone: 0 });
  }
}

/** 从目录树节点提取前 N 份需转码的 PPT / Word 路径 */
function collectFolderDocs(node: FolderNode | undefined, max = 8): string[] {
  if (!node) return [];
  const out: string[] = [];
  const visit = (n: FolderNode) => {
    for (const f of n.files) {
      if (out.length >= max) return;
      if (f.path && needsConvert(f.path)) out.push(f.path);
    }
    for (const c of n.folders) {
      if (out.length >= max) return;
      visit(c);
    }
  };
  visit(node);
  return out;
}

/** 收集收藏夹、当前学生关联目录和最近打开的前 8 份 PPT / Word 进行低优预热 */
export function collectIdleWarmTargets(): string[] {
  const st = useStore.getState();
  const lib = useLib.getState().lib;
  const resolvePath = (id: string) => lib?.files.get(id)?.path ?? id;
  const pickTop = (ids: string[], limit = 8) => {
    const out: string[] = [];
    for (const id of ids) {
      const p = resolvePath(id);
      if (p && needsConvert(p) && !out.includes(p)) {
        out.push(p);
        if (out.length >= limit) break;
      }
    }
    return out;
  };
  // 1. 最近打开的前 8 份 PPT / Word（含当前学生最近记录与全局最近）
  const stuRecentIds = (st.studentId && st.studentId !== 'free' ? (st.studentRecents?.[st.studentId] ?? []).map((x) => x.id) : []);
  const recentDocs = pickTop([...stuRecentIds, ...st.recents], 8);
  // 2. 收藏夹里的前 8 份 PPT / Word
  const favDocs = pickTop(st.favorites, 8);
  // 3. 当前学生关联目录里的前 8 份 PPT / Word
  const stu = st.students.find((s) => s.id === st.studentId);
  const folderDocs = stu?.folder && lib ? collectFolderDocs(lib.folders.get(stu.folder), 8) : [];
  return [...new Set([...recentDocs, ...favDocs, ...folderDocs])];
}

/** 教师窗口启动：非上课时段接着转上次没转完的；预缓存近期备课、收藏夹、当前学生目录与最近前 8 份 PPT/Word */
export function startPrepWarm() {
  if (started || !host.electron || host.role !== 'teacher') return;
  started = true;
  queue = load();
  const kick = () => {
    if (isLive(useRecording.getState().status.phase)) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const from = new Date(today.getTime() - 86400000).toISOString().slice(0, 10), to = new Date(today.getTime() + 3 * 86400000).toISOString().slice(0, 10);
    for (const p of useStudy.getState().data.preps ?? []) if (p.date >= from && p.date <= to) warmPrep(p);
    warmPaths(collectIdleWarmTargets());
    void run();
  };
  const delay = host.test ? 400 : 18000;
  if (useStudy.getState().loaded) setTimeout(kick, delay);
  else { const off = useStudy.subscribe((s) => { if (s.loaded) { off(); setTimeout(kick, delay); } }); }
  // 切换学生或新增收藏时，在非上课空闲期温和补充预缓存
  let lastStu = useStore.getState().studentId, lastFavLen = useStore.getState().favorites.length;
  useStore.subscribe((s) => {
    if (s.studentId === lastStu && s.favorites.length === lastFavLen) return;
    lastStu = s.studentId; lastFavLen = s.favorites.length;
    if (!isLive(useRecording.getState().status.phase)) warmPaths(collectIdleWarmTargets());
  });
}
export const warmState = () => ({ queue: [...queue], done: [...done], running });
