import { useStudy } from '../lib/studyStore';
import { pointLabel, levelText, RESULT_NAME } from '../lib/studyLogic';
import { MODE_NAME } from '../lib/fineLogic';
import { fmtT } from '../lib/timeline';
import type { RecordRow } from '../lib/recording';
import '../styles/analysis.css';

/** 同一精析在回放与发家长都可见；正文直接读取落盘版本，老录像回退到档案。 */
export function FullAnalysis({ record, onSeek }: { record: RecordRow; onSeek?: (t: number) => void }) {
  const data = useStudy(s => s.data), a = record.analysis;
  if (!a || a.error) return null;
  const sort = data.sorts?.find(s => s.id === a.sortId);
  const text = a.fullText || data.notes.filter(n => sort?.notes.includes(n.id)).map(n => n.text).join('\n\n') || a.summary;
  const time = (t: number) => <button type="button" className="link-btn" onClick={() => onSeek?.(t)} disabled={!onSeek}>{fmtT(t)}</button>;
  return <details className="full-analysis" data-qa="full-analysis">
    <summary>查看完整 AI 课堂精析</summary>
    <p className="analysis-meta">看画面：{a.visionModel || '历史记录未保存模型'}<br />精析与总结：{a.textModel || '历史记录未保存模型'}{a.elapsedMs !== undefined && ` · 耗时 ${Math.round(a.elapsedMs / 1000)} 秒`}</p>
    {!!a.skippedFrames?.length && <p role="status">已保留成功结果；跳过 {a.skippedFrames.reduce((n, f) => n + f.count, 0)} 张画面。{a.skippedFrames.map(f => `第 ${f.from + 1} 张：${f.reason}`).join('；')}</p>}
    <h4>课堂分段时间线</h4>
    {(a.segments?.length ? a.segments.map(s => ({ t: s.t0, title: s.title })) : record.chapters || []).map((s, i) => <p key={i}>{time(s.t)} {s.title}</p>)}
    <h4>逐题判定与把握度</h4>
    {a.items?.length ? a.items.map((x, i) => <p key={i}>{time(x.t0)} {x.stem}<br />{MODE_NAME[x.mode as keyof typeof MODE_NAME] || x.mode} · {RESULT_NAME[x.result as keyof typeof RESULT_NAME] || '未判定'}{x.level !== null && ` · ${levelText(x.level)}`} · 判断置信度 {Math.round(x.conf * 100)}%</p>) : <p>本次没有可用的逐题精析；请结合画面小结核对。</p>}
    {!!a.weak.length && <><h4>薄弱点建议</h4><p>{a.weak.map(pointLabel).join('；')}</p></>}
    <h4>下节课待办</h4>{a.todo?.length ? a.todo.map((x, i) => <p key={i}>{time(x.t)} {x.text}</p>) : <p>本次未提取到明确待办。</p>}
    <h4>写入档案的完整精析</h4><div className="analysis-text">{text || '本次没有精析正文。'}</div>
  </details>;
}
