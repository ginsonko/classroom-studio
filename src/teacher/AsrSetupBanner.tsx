// 1.9.0 离线语音组件下载进度可视化：
// 1) AsrTopChip：挂在教师端顶栏，仅在下载中或刚下载失败时显示，任何页面都能实时看到百分比与 MB，点开可看详情/取消/重试；
// 2) AsrReplayCard：挂在「回放」页顶部，没装组件时大白话解释它对 AI 精析的重要性并提供一键下载，下载中原地变大号实时进度条。
import { useState } from 'react';
import { Download, Loader2, Mic, RotateCcw, TriangleAlert, X } from 'lucide-react';
import { host } from '../lib/host';
import { asrApi, formatAsrProgress, startAsrInstall, useAsr } from '../lib/asr';
import { toast } from '../lib/toast';
import { useStore } from '../lib/store';
import '../styles/analysis.css';

/** 顶栏常驻实时下载胶囊：仅在语音组件下载中（running）或刚下载失败（error）时出现，装完自动隐藏不占空间 */
export function AsrTopChip() {
  const setup = useAsr((s) => s.state?.setup);
  const [open, setOpen] = useState(false);
  if (!host.electron || !setup || setup.installed) return null;
  if (setup.phase !== 'running' && setup.phase !== 'error') return null;

  const { pct, sizeText, speedText } = formatAsrProgress(setup);
  const running = setup.phase === 'running';
  const tip = running
    ? `${setup.step || '正在下载语音组件'}（${pct}%${sizeText ? ' · ' + sizeText : ''}${speedText ? ' · ' + speedText : ''}）· 点击查看详细进度或取消`
    : `语音组件下载失败：${setup.error || '网络波动'} · 点击查看原因并重试`;

  const onCancel = () => void asrApi.cancelInstall().then(() => { setOpen(false); return useAsr.getState().load(); }).catch((e) => toast((e as Error).message));
  const onRetry = () => void startAsrInstall().catch((e) => toast((e as Error).message));

  return (
    <div className="asr-chip-wrap" data-qa="asr-top-chip-wrap">
      <button
        className={'tb-asr-chip ' + (running ? 'running' : 'error')}
        data-qa="asr-top-chip"
        data-tip={open ? undefined : tip}
        onClick={() => setOpen((v) => !v)}
      >
        {running ? <Loader2 size={13} className="spin" /> : <TriangleAlert size={13} />}
        <span>{running ? '下载语音组件' : '语音组件失败'}</span>
        {running && <b className="num">{pct}%</b>}
      </button>
      {open && (
        <>
          <div className="pop-bg" onPointerDown={() => setOpen(false)} />
          <div className="pop asr-chip-pop" data-qa="asr-top-pop">
            <header>
              <b><Mic size={14} />离线语音转写组件</b>
              <button className="ghost" aria-label="关闭" onClick={() => setOpen(false)}><X size={13} /></button>
            </header>
            <p className="asr-pop-step">{running ? (setup.step || '正在准备下载…') : (setup.error || '下载中断，请重试')}</p>
            {running && (
              <>
                <div className="asr-prog-track"><i style={{ width: `${Math.max(2, pct)}%` }} /></div>
                <div className="asr-pop-meta num">
                  <span>{pct}%{sizeText ? ` · ${sizeText}` : ''}</span>
                  <span>{speedText || '连接加速节点中…'}</span>
                </div>
                <p className="asr-pop-hint">只需下载一次（永久本机离线、不花钱）。装好后自动把课堂原话转成文字，让 AI 精析更准确；期间可正常上课或备课。</p>
              </>
            )}
            {setup.lines.length > 0 && (
              <div className="asr-pop-logs">{setup.lines.slice(-3).map((l, i) => <div key={i}>{l}</div>)}</div>
            )}
            <footer>
              {running ? (
                <button className="ghost" data-qa="asr-top-cancel" onClick={onCancel}>取消下载</button>
              ) : (
                <button className="btn-cue" data-qa="asr-top-retry" onClick={onRetry}><RotateCcw size={12} />重试下载（断点续传）</button>
              )}
              <span className="flex" />
              <button onClick={() => { useStore.getState().set({ page: 'replay' }); setOpen(false); }}>去回放页</button>
            </footer>
          </div>
        </>
      )}
    </div>
  );
}

/** 回放页顶部语音组件状态卡：未装时一眼看清为什么需要它，下载中显示大号实时进度条、已下 MB 与网速；已装好则隐藏不打扰 */
export function AsrReplayCard() {
  const setup = useAsr((s) => s.state?.setup);
  if (!host.electron || !setup || !setup.supported || setup.installed) return null;

  const { pct, sizeText, speedText } = formatAsrProgress(setup);
  const running = setup.phase === 'running';
  const failed = setup.phase === 'error';

  const onInstall = () => void startAsrInstall().catch((e) => toast('没能开始下载：' + (e as Error).message));
  const onCancel = () => void asrApi.cancelInstall().then(() => useAsr.getState().load()).catch((e) => toast((e as Error).message));

  return (
    <section className={'asr-replay-card ' + (running ? 'running' : failed ? 'error' : 'idle')} data-qa="asr-replay-card">
      <div className="asr-rc-ico">
        {running ? <Loader2 size={20} className="spin" /> : failed ? <TriangleAlert size={20} /> : <Mic size={20} />}
      </div>
      <div className="asr-rc-main">
        <div className="asr-rc-head">
          <b>
            {running
              ? `正在下载离线语音组件 · ${pct}%`
              : failed
                ? '离线语音组件下载未完成'
                : `未安装离线语音组件（约 ${setup.mb || 238} MB，只需下载一次）`}
          </b>
          {running && (
            <span className="asr-rc-stat num">
              {sizeText}{speedText ? ` · ${speedText}` : ''}
            </span>
          )}
        </div>
        {running ? (
          <>
            <div className="asr-prog-track"><i style={{ width: `${Math.max(2, pct)}%` }} /></div>
            <small>{setup.step || '正在准备下载…'} · 下载完成后会自动给最近课堂转写原话并开启 AI 逐题精析，可先去备课</small>
          </>
        ) : failed ? (
          <small className="asr-rc-err">{setup.error || '网络不稳定'} · 已下载的文件会自动保留，点重试接着下</small>
        ) : (
          <small>装好后自动把老师和学生的课堂对话在本机免费转成文字（不联网、不花钱），AI 课后分析才能听懂原话并给出逐题掌握度精析。</small>
        )}
      </div>
      <div className="asr-rc-act">
        {running ? (
          <button className="btn-cue" data-qa="asr-card-cancel" onClick={onCancel}>取消</button>
        ) : (
          <button className="btn-cue pri" data-qa="asr-card-install" onClick={onInstall}>
            {failed ? <><RotateCcw size={13} />重试下载</> : <><Download size={13} />一键下载语音组件</>}
          </button>
        )}
      </div>
    </section>
  );
}
