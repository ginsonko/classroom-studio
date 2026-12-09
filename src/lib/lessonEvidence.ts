import { dateKey } from '../doc/scheduleModel';
import type { RecordRow } from './recording';
import type { StudyData, StudentFile } from './studyLogic';

export function validLessonRecording(r: Pick<RecordRow, 'phase' | 'quiet' | 'startedAt' | 'endedAt'>) {
  return r.quiet !== true && ['complete', 'converting'].includes(r.phase) && !!r.startedAt && !!r.endedAt && r.endedAt - r.startedAt >= 120000;
}
export function lessonEvidence(studentId: string, date: string, groupId: string | undefined, records: RecordRow[], data: Pick<StudyData, 'attempts'>, files: StudentFile[]) {
  return records.some((r) => validLessonRecording(r) && (r.studentId === studentId || (!!groupId && r.studentId === groupId)) && dateKey(new Date(r.startedAt!)) === date)
    || data.attempts.some((a) => a.studentId === studentId && dateKey(new Date(a.at)) === date)
    || files.some((f) => f.studentId === studentId && f.kind === 'board' && dateKey(new Date(f.at)) === date);
}
