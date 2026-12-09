// 1.9.0 资料库「最近」按学生看：只列出该学生名下真实打开过的课件并显示上次使用日期，
// 不再混入板书 PDF/图片、课后总结和家长反馈长图；若某学生 studentRecents 为空，支持从历史录像 chapters (kind==='material') 温和回填一次。
import type { LessonNote, StudentFile } from './studyLogic';

export interface StudentRecentEntry {
  id: string;
  at: number;
}

export interface RecentItem {
  id: string;
  path: string;
  title: string;
  at: string;
  atMs: number;
  dateLabel: string;
  opened: true;
  why: string;
}

export interface RecordingForBackfill {
  studentId?: string | null;
  startedAt?: number;
  createdAt?: string;
  chapters?: { t?: number; kind?: string; title?: string; ref?: string }[];
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
const nameOf = (p: string) => p.replace(/\\/g, '/').split('/').pop()?.replace(/\.[^.]+$/, '') ?? p;

/** 判断是否为黑板、互动演示、局部选区等非资料库真实课件的临时 ID（touch 与最近列表均应跳过） */
export function isTempMaterialId(id: string): boolean {
  if (!id || id === 'board') return true;
  return /^(board-|sim:|demo:|kit:|s3d:|anim:|region:|showcase:|mock:)/i.test(id);
}

/** 判断是否为自动生成的板书 PDF / 课后总结 / 家长反馈长图等非教学原课件产物 */
export function isNonCoursewareArtifact(pathOrId: string, excludedNormPaths?: Set<string>): boolean {
  if (!pathOrId || isTempMaterialId(pathOrId)) return true;
  const k = norm(pathOrId);
  if (excludedNormPaths?.has(k)) return true;
  const base = k.split('/').pop() ?? k;
  return /(?:课堂板书|板书导出|家长版反馈|家长反馈|课后反馈|课后总结)\.(?:pdf|png|jpe?g|webp|md|docx?)$/i.test(base);
}

/** 格式化上次使用日期（同日显示今天、跨年带年份、同一年显示 MM/DD） */
export function formatRecentDate(atMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(atMs) || atMs <= 0) return '';
  const d = new Date(atMs), now = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) return '昨天';
  if (d.getFullYear() !== now.getFullYear()) return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

/**
 * 按学生获取该生名下真实打开过的课件列表（按最近打开时间倒序，最多 60 条）。
 * 自动剔除板书导出、课后总结与家长反馈长图。
 */
export function studentRecent(o: {
  studentId: string;
  studentRecents?: Record<string, StudentRecentEntry[]> | StudentRecentEntry[];
  pathOf?: (id: string) => string;
  titleOf?: (id: string) => string;
  files?: StudentFile[];
  lessons?: LessonNote[];
  max?: number;
  nowMs?: number;
}): RecentItem[] {
  if (!o.studentId || o.studentId === 'free') return [];
  const rawList = Array.isArray(o.studentRecents) ? o.studentRecents : (o.studentRecents?.[o.studentId] ?? []);
  if (!rawList.length) return [];

  // 收集需排除的板书导出文件与课后反馈长图路径
  const excluded = new Set<string>();
  for (const f of o.files ?? []) {
    if (f.kind === 'board' && f.path) excluded.add(norm(f.path));
  }
  for (const l of o.lessons ?? []) {
    for (const p of l.files ?? []) if (p) excluded.add(norm(p));
  }

  const byPath = new Map<string, RecentItem>();
  for (const entry of rawList) {
    if (!entry || typeof entry.id !== 'string' || isTempMaterialId(entry.id)) continue;
    const path = o.pathOf ? o.pathOf(entry.id) : entry.id;
    if (!path || isNonCoursewareArtifact(path, excluded) || isNonCoursewareArtifact(entry.id, excluded)) continue;
    const k = norm(path);
    const atMs = Number.isFinite(entry.at) && entry.at > 0 ? entry.at : 0;
    const was = byPath.get(k);
    if (was && was.atMs >= atMs) continue;
    const title = (o.titleOf ? o.titleOf(entry.id) : '') || nameOf(path);
    const dateLabel = formatRecentDate(atMs, o.nowMs);
    byPath.set(k, {
      id: entry.id,
      path,
      title,
      at: atMs > 0 ? new Date(atMs).toISOString() : '',
      atMs,
      dateLabel,
      opened: true,
      why: dateLabel ? `上次使用 ${dateLabel}` : '最近打开',
    });
  }

  return [...byPath.values()]
    .sort((a, b) => b.atMs - a.atMs)
    .slice(0, o.max ?? 60);
}

/**
 * 温和历史自动回填：当某位学生的 studentRecents 为空时，
 * 从其历史课堂录像 chapters 中筛选 kind === 'material' 且命中当前资料库的课件记录自动回填一次。
 */
export function backfillStudentRecents(o: {
  studentId: string;
  existing?: StudentRecentEntry[];
  recordings: RecordingForBackfill[];
  matchLibrary: (ref?: string, title?: string) => string | null;
  excludedPaths?: Iterable<string>;
  max?: number;
}): StudentRecentEntry[] {
  if (!o.studentId || o.studentId === 'free') return [];
  if (o.existing && o.existing.length > 0) return o.existing;

  const excluded = new Set<string>();
  for (const p of o.excludedPaths ?? []) if (p) excluded.add(norm(p));

  const latest = new Map<string, number>();
  for (const rec of o.recordings ?? []) {
    if (!rec || rec.studentId !== o.studentId) continue;
    const baseMs = (Number(rec.startedAt) > 0 ? Number(rec.startedAt) : Date.parse(rec.createdAt || '')) || 0;
    for (const ch of rec.chapters ?? []) {
      if (!ch || ch.kind !== 'material') continue;
      const libId = o.matchLibrary(ch.ref, ch.title);
      if (!libId || isNonCoursewareArtifact(libId, excluded)) continue;
      const at = Math.max(1, Math.round((baseMs || Date.now()) + Math.max(0, Number(ch.t) || 0) * 1000));
      if ((latest.get(libId) ?? 0) < at) latest.set(libId, at);
    }
  }

  return [...latest.entries()]
    .map(([id, at]) => ({ id, at }))
    .sort((a, b) => b.at - a.at)
    .slice(0, o.max ?? 60);
}
