// 学情的课堂动作：从学生画面收题、记作答、后台 AI 识题。
import { create } from 'zustand';
import { ai, type AiConfig } from './ai';
import { host } from './host';
import { useStore } from './store';
import { addQuestion, nowIso, patchQuestion, recordAttempt, sid, useStudy } from './studyStore';
import { lessonByAi, online, readQuestion } from './studyAi';
import { coveredLabels, guessDifficulty, guessPoints, guessType, homeworkMarkdown, lessonByRules, pointLabel, questionSubject, type LessonNote, type Prep, type Question, type Result } from './studyLogic';
import { oneLineOf, parentMarkdown } from './parentReport';
import { familyOf } from './subjects';
import { nodeInfo, rootText, traceBack } from './knowledgeNet';
import { learningOf, subjectOfStudent } from './subjectState';

export type DocOut = { out: string[]; errors: string[] };
export const dayKey = (iso: string | number = Date.now()) => { const d = new Date(iso), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/** 某天的课后总结：当天作答 + 笔记 + 知识网络里的前置薄弱点 → AI（没配置就用规则模板） */
export async function buildLessonNote(o: { studentId: string; name: string; date: string; topic: string; minutes?: number; notes?: string; homework?: string; id?: string; groupId?: string; analysisAt?: string; textModel?: string }): Promise<{ note: LessonNote; warning?: string }> {
  const data = useStudy.getState().data, qs = new Map(data.questions.map((q) => [q.id, q]));
  const todays = data.attempts.filter((a) => a.studentId === o.studentId && dayKey(a.at) === o.date && qs.has(a.questionId)).map((a) => ({ a, q: qs.get(a.questionId)! }));
  const bad = [...new Set(todays.filter((x) => x.a.result !== 'right').flatMap((x) => x.q.points))];
  const subject = subjectOfStudent(o.studentId);
  const roots = traceBack(bad, nodeInfo(o.studentId, data, learningOf(o.studentId, subject), subject)).filter((r) => !bad.includes(r.key)).slice(0, 3).map(rootText);
  // 这天的课堂精析（AI 听了课堂录像写进档案的）也给写总结的模型看
  // 重分析显式传来最新正文时，不混入旧版本；普通生成只使用仍有效的归档分析。
  const seenRecords = new Set<string>();
  const latestSorts = [...(data.sorts ?? [])].reverse().filter(s => {
    if (s.undone || !s.recordId || !s.studentIds.includes(o.studentId) || (s.date ?? dayKey(s.at)) !== o.date || seenRecords.has(s.recordId)) return false;
    seenRecords.add(s.recordId); return true;
  });
  const activeNotes = new Set(latestSorts.flatMap(s => s.notes));
  const fine = o.analysisAt && o.notes ? [] : (data.notes ?? []).filter((n) => n.studentId === o.studentId && n.kind === 'teacher' && !n.todo && (activeNotes.size ? activeNotes.has(n.id) : dayKey(n.at) === o.date) && /^课堂(精析|录像小结)（/.test(n.text)).sort((a, b) => b.at.localeCompare(a.at)).map((n) => n.text.slice(0, 6000));
  // 1.7.0：这节课的备课、录像里认出来的题（含老师讲的例题）、上节课一句话，一起给写总结的模型
  const prep = (data.preps ?? []).filter((p) => p.studentId === o.studentId && p.date === o.date).sort((a, b) => b.at.localeCompare(a.at))[0];
  const covered = coveredOn(o.studentId, o.date);
  const last = [...data.lessons].filter((l) => l.studentId === o.studentId && l.date < o.date && l.id !== o.id).sort((a, b) => b.date.localeCompare(a.date))[0];
  // 给写总结的模型看完整一点的题干（它给每道题写「练了什么」标签）；记进总结、给家长看的是短标签
  const coveredForAi = covered.map((x) => (x.point ? x.point + '：' : '') + (x.stem || x.tag)).filter(Boolean);
  const coveredForShow = coveredLabels(covered);
  const input = { student: o.name, topic: o.topic, minutes: o.minutes, attempts: todays, notes: [o.notes ?? '', ...fine].filter((x) => x.trim()).join('\n\n'), homework: o.homework ?? '', roots, subject, ...(prep ? { prep: prepText(prep) } : {}), covered: coveredForAi, ...(last ? { last: oneLineOf(last) } : {}) };
  const base = { analysisAt: o.analysisAt, id: o.id ?? sid(), studentId: o.studentId, subject, date: o.date, at: nowIso(), topic: o.topic, minutes: o.minutes, homework: o.homework || undefined, ...(o.groupId ? { groupId: o.groupId } : {}), ...(coveredForShow.length ? { covered: coveredForShow.slice(0, 12) } : {}) };
  try {
    const cfg = await aiConfig();
    const settings = await host.call<{ analysisTextModel?: string }>('settings').catch(() => ({} as { analysisTextModel?: string }));
    const model = o.textModel || settings.analysisTextModel || cfg?.model;
    const enabled = online(cfg && { ...cfg, model: model || '' });
    const r = enabled ? await lessonByAi(input, model) : lessonByRules(input);
    return { note: { ...base, ...r, via: enabled ? 'ai' : 'rules' } };
  } catch (e) {
    return { note: { ...base, ...lessonByRules(input), via: 'rules' }, warning: (e as Error).message + '。已改用规则模板生成，可以直接编辑。' };
  }
}

/** 备课记录 → 一句话（给写总结、课前卡片用） */
export function prepText(p: Prep): string {
  const sum = (p.summary || p.plan.replace(/^#+.*$/gm, '').replace(/\s+/g, ' ').trim()).slice(0, 160);
  return [p.topic, p.points.length ? '知识点：' + p.points.map((k) => pointLabel(k).split(' · ').pop()).join('、') : '', sum].filter(Boolean).join('；');
}
/** 这节课讲到 / 做过的题：tag 是模型给的「练了什么」标签，point 是第一个知识点名，stem 是给模型看的题干 */
export interface CoveredItem { qid: string; tag: string; point: string; stem: string }
/** 某天课堂录像分析认出来的题：学生做的、老师讲的例题都算 */
export function coveredOn(studentId: string, date: string): CoveredItem[] {
  const d = useStudy.getState().data, qs = new Map(d.questions.map((q) => [q.id, q])), out: CoveredItem[] = [], seen = new Set<string>();
  for (const s of d.sorts ?? []) {
    if (s.undone || !s.recordId || !s.studentIds.includes(studentId) || (s.date ?? dayKey(s.at)) !== date) continue;
    for (const id of [...new Set([...s.questions, ...(s.taught ?? []), ...s.attempts.map((a) => d.attempts.find((x) => x.id === a)?.questionId ?? '')])]) {
      const q = qs.get(id);
      if (!q || seen.has(id)) continue;
      const stem = (q.stem ?? '').replace(/\s+/g, ' ').replace(/\$[^$]*\$/g, (m) => m).trim();
      const tag = (q.tag ?? '').replace(/\s+/g, ' ').trim();
      if (!stem && !tag) continue;
      seen.add(id);
      out.push({ qid: id, tag, point: q.points.length ? pointLabel(q.points[0]).split(' · ').pop() ?? '' : '', stem: stem.slice(0, 100) });
    }
  }
  return out.slice(0, 30);
}

/** 保存课后总结；第一次保存时学生课次 +1 */
export function saveLesson(n: LessonNote) {
  const before = useStudy.getState().data.lessons, isNew = !before.some((l) => l.id === n.id);
  // 班组课：这天第一份成员总结出来时，班组自己也算上了一节
  const groupNew = isNew && !!n.groupId && !before.some((l) => l.groupId === n.groupId && l.date === n.date);
  useStudy.getState().update((d) => ({ ...d, lessons: isNew ? [...d.lessons, n] : d.lessons.map((l) => (l.id === n.id ? n : l)) }));
  if (isNew) { const st = useStore.getState(); st.set({ students: st.students.map((s) => (s.id === n.studentId || (groupNew && s.id === n.groupId) ? { ...s, lessons: (Number(s.lessons) || 0) + 1, lastTopic: n.topic || s.lastTopic, lastAt: new Date().toISOString() } : s)) }); }
}

/** 课后总结导出（长图 png / Word / PDF），文件记到这条总结上 */
export async function lessonDocument(n: LessonNote, name: string, formats: string[]): Promise<DocOut> {
  saveLesson(n);
  // 1.7.0 导出的是家长版：只留家长需要的部分，每块不同版式、插画式背景（长图在微信里直接看）
  const r = await host.call<DocOut>('study.document', { kind: 'lesson', title: `${name}-${n.date}-课后反馈-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, markdown: parentMarkdown(n, name, familyOf(n.subject)), formats });
  // 导出期间老师可能改了评语；旧版本的图不能追加到新版本总结上。
  useStudy.getState().update((d) => ({ ...d, lessons: d.lessons.map((l) => (l.id === n.id && l.at === n.at && l.parent === n.parent && l.topic === n.topic ? { ...l, files: [...(l.files ?? []), ...r.out] } : l)) }));
  return r;
}

export function homeworkTitle(name: string, points: string[]) {
  const d = new Date();
  return `${name}-${points.slice(0, 2).map((k) => pointLabel(k).split(' · ').pop()).join('、') || '综合练习'}-作业-${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 作业导出 Word + PDF（答案另起一页），记进作业历史 */
export async function exportHomework(o: { studentId: string; name: string; title: string; questions: Question[]; points: string[] }): Promise<DocOut> {
  const r = await host.call<DocOut>('study.document', { kind: 'homework', title: o.title, markdown: homeworkMarkdown(o.title, o.name, o.questions, '答案在最后一页，订正后再看。'), formats: ['docx', 'pdf'] });
  useStudy.getState().update((d) => ({ ...d, homework: [...d.homework, { id: sid(), studentId: o.studentId, title: o.title, at: nowIso(), questionIds: o.questions.map((q) => q.id), points: o.points, files: r.out }] }));
  return r;
}

export const useReading = create<{ ids: string[]; errors: Record<string, string> }>()(() => ({ ids: [], errors: {} }));
export async function aiConfig(): Promise<AiConfig | null> { try { return await ai.config(); } catch { return null; } }

const AUTO = 'cs.study.autoRead';
export const autoReadOn = () => localStorage.getItem(AUTO) !== '0';
export const setAutoRead = (on: boolean) => localStorage.setItem(AUTO, on ? '1' : '0');

/** 别的分页（知识网络）带着知识点跳到组作业 */
let hwPreset: { points: string[]; prereq: boolean } | null = null;
export function presetHomework(p: { points: string[]; prereq: boolean }) { hwPreset = p; }
export function takeHomeworkPreset() { const p = hwPreset; hwPreset = null; return p; }

/** 后台识题：有图就让看图模型转写，结果只填老师还没填的字段。同一道题正在识别时，等那一次结束 */
export async function readInBackground(id: string, cfg?: AiConfig | null): Promise<void> {
  if (useReading.getState().ids.includes(id)) {
    await new Promise<void>((done) => { const off = useReading.subscribe((s) => { if (!s.ids.includes(id)) { off(); done(); } }); });
    return;
  }
  const c = cfg === undefined ? await aiConfig() : cfg;
  const q = useStudy.getState().data.questions.find((x) => x.id === id);
  if (!q || useReading.getState().ids.includes(id)) return;
  const subject = questionSubject(q);
  if (!online(c)) {
    if (q.stem) patchQuestion(id, { points: q.points.length ? q.points : guessPoints(q.stem, subject), difficulty: q.difficulty || guessDifficulty(q.stem), qtype: q.qtype !== '其他' ? q.qtype : guessType(q.stem, subject) });
    return;
  }
  useReading.setState((s) => ({ ids: [...s.ids, id], errors: { ...s.errors, [id]: '' } }));
  try {
    const image = q.image ? await host.call<string>('study.imageData', q.image) : undefined;
    const r = await readQuestion(c, { text: q.stem, image, subject });
    const now = useStudy.getState().data.questions.find((x) => x.id === id);
    if (!now) return;
    patchQuestion(id, {
      stem: now.stem || r.stem, answer: now.answer || r.answer, analysis: now.analysis || r.analysis,
      points: now.points.length ? now.points : r.points, difficulty: r.difficulty, qtype: r.qtype,
    });
  } catch (e) {
    useReading.setState((s) => ({ errors: { ...s.errors, [id]: (e as Error).message } }));
  } finally {
    useReading.setState((s) => ({ ids: s.ids.filter((x) => x !== id) }));
  }
}

// 同一页 20 分钟内再记一次作答，算同一道题（先错后订正对，不会变成两道题）
const recent = new Map<string, { id: string; at: number }>();
const pageKey = () => { const st = useStore.getState(); return `${st.pgm.materialId}#${st.pgm.page}#${st.pgm.slide}`; };

export function currentQuestion(): Question | undefined {
  const r = recent.get(pageKey());
  if (!r || Date.now() - r.at > 20 * 60000) return undefined;
  return useStudy.getState().data.questions.find((q) => q.id === r.id);
}

/** 把学生画面上的题收进收件箱；result 给了就同时记一次作答 */
export async function captureFromScreen(o: { result?: Result; studentId?: string; fresh?: boolean } = {}): Promise<{ q: Question; reused: boolean }> {
  let q = o.fresh ? undefined : currentQuestion();
  const reused = !!q;
  if (!q) {
    const shot = await ai.screen();
    const image = await host.call<string>('study.image', shot);
    const st = useStore.getState();
    q = addQuestion({ stem: '', image, answer: '', analysis: '', points: [], subject: subjectOfStudent(o.studentId ?? st.studentId), difficulty: 3, qtype: '其他', source: `${st.pgmMat.title}${st.pgmMat.kind === 'board' ? '' : ` 第 ${st.pgm.page + 1} 页`}`, origin: 'board', status: 'inbox' });
    recent.set(pageKey(), { id: q.id, at: Date.now() });
    if (autoReadOn()) void readInBackground(q.id);
  } else recent.set(pageKey(), { id: q.id, at: Date.now() });
  if (o.result && o.studentId) recordAttempt(o.studentId, q.id, o.result);
  return { q, reused };
}
