import { validLessonRecording } from './lessonEvidence';
import { dateKey } from '../doc/scheduleModel';
import { isGroup, membersOf } from './groups';
import { packOf, studentSubject } from './subjects';
import type { Student } from './types';
import type { RecordRow } from './recording';
import type { LessonNote, StudentFile, Homework } from './studyLogic';
const dayKey = (value: string | number) => dateKey(new Date(value));

export interface LessonBundle {
  key: string;
  date: string;
  sortTime: number;
  studentId: string;
  studentName: string;
  subjectName: string;
  isGroupLesson: boolean;
  groupMembers: Student[];
  record?: RecordRow;
  durationMin: number | null;
  notesByStudent: Map<string, LessonNote>;
  boardFiles: StudentFile[];
  homeworks: Homework[];
  docFiles: StudentFile[];
}

/** 将录像、课后总结、当天板书与作业智能聚合成按堂排列的「课后交付袋」 */
export function buildBundles(
  records: RecordRow[],
  students: Student[],
  lessons: LessonNote[],
  files: StudentFile[],
  homeworks: Homework[],
): LessonBundle[] {
  const stuMap = new Map(students.map((s) => [s.id, s]));
  const bundles = new Map<string, LessonBundle>();

  const ensureBundle = (studentId: string, date: string, sortTime: number, record?: RecordRow): LessonBundle => {
    const sid = studentId || 'free';
    // 同一学生同一天有多段录像时按 record.id 独立成堂；无录像时按 sid@date 聚合
    const exactKey = record ? `rec:${record.id}` : `day:${sid}@${date}`;
    const existing = bundles.get(exactKey);
    if (existing) return existing;

    const stu = stuMap.get(sid);
    const grp = stu && isGroup(stu);
    const members = grp ? membersOf(stu, students) : [];
    const pack = packOf(studentSubject(stu));
    const dur = record?.startedAt && record?.endedAt ? Math.max(1, Math.round((record.endedAt - record.startedAt) / 60_000)) : null;

    const b: LessonBundle = {
      key: exactKey,
      date,
      sortTime,
      studentId: sid,
      studentName: stu?.name || (sid === 'free' ? '自由课堂' : '未命名学生'),
      subjectName: pack.name,
      isGroupLesson: !!grp,
      groupMembers: members,
      record,
      durationMin: dur,
      notesByStudent: new Map(),
      boardFiles: [],
      homeworks: [],
      docFiles: [],
    };
    bundles.set(exactKey, b);
    return b;
  };

  // 1. 先放入已完成或正在转换的课堂录像
  const sortedRecs = [...records]
    .filter(validLessonRecording)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  for (const r of sortedRecs) {
    const t = r.endedAt || r.startedAt || new Date(r.createdAt).getTime() || Date.now();
    const d = dayKey(r.startedAt || r.createdAt || t);
    ensureBundle(r.studentId || 'free', d, t, r);
  }

  // 判断某个课堂交付袋是否归属该学生（含一对二/班组课成员归属）
  const belongsToStudent = (b: LessonBundle, sid: string): boolean =>
    b.studentId === sid || (b.isGroupLesson && b.groupMembers.some((m) => m.id === sid));

  // 查找某学生最匹配的课堂交付袋：
  // 1. 优先匹配同一自然日（b.date === date）的堂次；同一天有多堂课时按时间距离就近归入；
  // 2. 兼容跨零点夜课（如 23:00 开课、00:10 下课后保存板书/导出作业/生成总结）：
  //    若当日尚无堂次，但该学生有一堂跨零点结束在 date 当天（或下课后 4 小时内生成该资料）的录像堂次，
  //    则自动归入这堂刚下课的录像堂次，避免跨午夜把同一堂课拆成两个条目；
  // 3. 若均未命中，则按 sid@date 新建无录像堂次。
  const matchDayBundle = (sid: string, date: string, itemTime: number): LessonBundle => {
    let bestSameDay: LessonBundle | null = null;
    let bestSameDayGap = Infinity;
    for (const b of bundles.values()) {
      if (b.date !== date || !belongsToStudent(b, sid)) continue;
      const gap = Math.abs(b.sortTime - itemTime);
      if (gap < bestSameDayGap) {
        bestSameDay = b;
        bestSameDayGap = gap;
      }
    }
    if (bestSameDay) return bestSameDay;

    let bestCrossMidnight: LessonBundle | null = null;
    let bestCrossGap = Infinity;
    for (const b of bundles.values()) {
      if (!b.record || !belongsToStudent(b, sid)) continue;
      const recStart = b.record.startedAt || new Date(b.record.createdAt).getTime() || b.sortTime;
      const recEnd = b.record.endedAt || recStart;
      const endedOnDate = Boolean(b.record.endedAt && dayKey(b.record.endedAt) === date);
      const nearAfterClass = itemTime >= recStart - 30 * 60_000 && itemTime <= recEnd + 4 * 3600_000;
      if (!endedOnDate && !nearAfterClass) continue;
      const gap = Math.abs(recEnd - itemTime);
      if (gap < bestCrossGap) {
        bestCrossMidnight = b;
        bestCrossGap = gap;
      }
    }
    if (bestCrossMidnight) return bestCrossMidnight;

    return ensureBundle(sid, date, itemTime);
  };

  // 2. 挂入课后总结（含班组课成员各自的总结）
  for (const l of lessons) {
    const targetSid = l.groupId || l.studentId;
    const t = new Date(l.at || l.date).getTime() || Date.now();
    const b = matchDayBundle(targetSid, l.date, t);
    if (!b.notesByStudent.has(l.studentId)) {
      b.notesByStudent.set(l.studentId, l);
    }
    if (!b.durationMin && l.minutes) b.durationMin = l.minutes;
  }

  // 3. 挂入当天板书与归档文件
  for (const f of files) {
    if (!f.studentId || f.studentId === 'free') continue;
    const t = new Date(f.at).getTime() || Date.now();
    const d = dayKey(t);
    const b = matchDayBundle(f.studentId, d, t);
    if (f.kind === 'board') b.boardFiles.push(f);
    else b.docFiles.push(f);
  }

  // 4. 挂入当天导出的课后作业（兼容旧存档 createdAt 字段）
  for (const hw of homeworks) {
    if (!hw.studentId) continue;
    const rawAt = hw.at || (hw as { createdAt?: string }).createdAt || '';
    const t = new Date(rawAt).getTime() || Date.now();
    const d = dayKey(t);
    const b = matchDayBundle(hw.studentId, d, t);
    b.homeworks.push(hw);
  }

  return [...bundles.values()].filter(b => b.record || [...b.notesByStudent.values()].some(n => !!(n.parent?.trim() || n.summary?.trim())) || b.boardFiles.length || b.homeworks.length).sort((a, b) => b.sortTime - a.sortTime).slice(0, 60);
}
