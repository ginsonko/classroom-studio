import type { LessonNote } from './studyLogic';

/** 生成前后都检查版本：模型等待期间老师改了评语，也不能覆盖。 */
export async function refreshAnalysisNote(o: {
  previous: LessonNote; analysisAt: string;
  current: () => LessonNote | undefined;
  build: () => Promise<LessonNote>;
  publish: (note: LessonNote) => Promise<void>;
}) {
  if (o.previous.editedByTeacher || (o.previous.analysisAt || '') >= o.analysisAt) return false;
  const next = await o.build(), current = o.current();
  if (!current || current.editedByTeacher || current.at !== o.previous.at || current.parent !== o.previous.parent || current.topic !== o.previous.topic) return false;
  await o.publish({ ...current, ...next, id: current.id, sends: current.sends, files: current.files, editedByTeacher: false, analysisAt: o.analysisAt });
  return true;
}
