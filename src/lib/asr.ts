// 课后语音转写（主进程 electron/asr.cjs）：组件下载进度、正在转哪一节、转写结果和搜索。
import { create } from 'zustand';
import { host } from './host';
import { toast } from './toast';
import { useRecording } from './recording';
import { useStore } from './store';
import type { Speaker, Transcript } from './transcript';

export { lineAt, matchLine, talkBands, WHO_NAME, type Speaker, type Transcript, type TranscriptSeg } from './transcript';

export interface AsrSetupState {
  phase: 'idle' | 'running' | 'done' | 'error';
  step: string;
  pct: number;
  lines: string[];
  error?: string;
  installed: boolean;
  bundled?: boolean;
  supported: boolean;
  platform: string;
  mb: number;
  /** 1.9.0 实时已下载字节、总字节、下载速度与当前文件序号 */
  doneBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  fileIndex?: number;
  fileCount?: number;
}
export interface AsrState { setup: AsrSetupState; enabled: boolean; paused: boolean; current: { id: string; title?: string; pct: number } | null; queue: string[] }
/** recording.json 里记的转写状态 */
export interface TranscriptMeta { phase: 'running' | 'done' | 'error'; at?: string; error?: string; count?: number; counts?: Partial<Record<Speaker, number>>; split?: string }
export interface TranscriptHit { id: string; title?: string; studentId: string | null; createdAt: string; t0: number; t1: number; who: Speaker; text: string }

/** 格式化已下载/总大小与实时网速，供顶栏胶囊、回放页与设置页共用 */
export function formatAsrProgress(setup: AsrSetupState | null | undefined): { pct: number; sizeText: string; speedText: string } {
  const pct = Math.max(0, Math.min(100, Math.round(setup?.pct ?? 0)));
  const totalMb = setup?.totalBytes ? Math.round(setup.totalBytes / 1048576) : (setup?.mb ?? 238);
  const doneMb = setup?.doneBytes !== undefined ? Math.min(totalMb, Math.round(setup.doneBytes / 1048576)) : Math.round(totalMb * pct / 100);
  const sizeText = totalMb > 0 ? `${doneMb}/${totalMb} MB` : '';
  const bps = setup?.speedBps ?? 0;
  const speedText = bps >= 1048576 ? `${(bps / 1048576).toFixed(1)} MB/s` : bps >= 10240 ? `${Math.round(bps / 1024)} KB/s` : '';
  return { pct, sizeText, speedText };
}

export const asrApi = {
  state: () => host.call<AsrState>('asr.state'),
  install: () => host.call<AsrSetupState>('asr.install'),
  cancelInstall: () => host.call<boolean>('asr.cancelInstall'),
  uninstall: () => host.call<AsrSetupState>('asr.uninstall'),
  transcribe: (id: string) => host.call<AsrState>('asr.transcribe', id),
  transcript: (id: string) => host.call<Transcript | null>('asr.transcript', id),
  search: (q: string, studentId?: string) => host.call<TranscriptHit[]>('asr.search', { q, studentId }),
};

/** 统一的一键启动语音组件下载入口：立刻拉起下载并提醒老师可在顶栏/回放页看实时进度 */
export async function startAsrInstall(): Promise<AsrSetupState | null> {
  const cur = useAsr.getState().state?.setup;
  if (cur?.phase === 'running') {
    const p = formatAsrProgress(cur);
    toast(`语音组件正在下载中（${p.pct}%${p.sizeText ? ' · ' + p.sizeText : ''}），装好后会自动开始转写`, { ms: 5000 });
    return cur;
  }
  const next = await asrApi.install();
  await useAsr.getState().load();
  toast('已开始下载离线语音组件，顶栏和「回放」页顶部可随时查看实时进度，你可以先正常上课或备课', { ms: 6000 });
  return next;
}

export const useAsr = create<{ state: AsrState | null; load: () => Promise<void> }>()((set) => ({
  state: null,
  load: async () => { if (!host.electron) return; try { set({ state: await asrApi.state() }); } catch { /* 老版本主进程 */ } },
}));

if (host.electron && host.role === 'teacher') {
  let prevSetupPhase: AsrSetupState['phase'] | undefined;
  host.onEvent((e) => {
    if (e?.type === 'asr' && e.state) {
      prevSetupPhase = e.state.setup?.phase;
      useAsr.setState({ state: e.state });
    }
    if (e?.type === 'asrSetup' && e.state) {
      const next = e.state as AsrSetupState;
      const was = prevSetupPhase ?? useAsr.getState().state?.setup?.phase;
      prevSetupPhase = next.phase;
      useAsr.setState((s) => ({ state: s.state ? { ...s.state, setup: next } : s.state }));
      // 首次拉取还没回来时主动同步一次，避免错过进度展示
      if (!useAsr.getState().state) void useAsr.getState().load();
      // 实时通知下载终态：绝不静默消失
      if (was === 'running' && next.phase === 'done') {
        void useAsr.getState().load();
        toast('离线语音组件装好了！已自动开启课堂原话转写与 AI 逐题精析', {
          ms: 9000,
          action: { label: '去回放看看', run: () => useStore.getState().set({ page: 'replay' }) },
        });
      } else if (was === 'running' && next.phase === 'error') {
        toast(`语音组件没下完：${next.error || '网络波动'}（已下载的文件会保留，点重试接着下）`, {
          ms: 12000,
          action: { label: '重试下载', run: () => { void startAsrInstall().catch((err) => toast('重试失败：' + (err as Error).message)); } },
        });
      }
    }
    if (e?.type === 'asrDone') {
      useRecording.setState((s) => ({ rev: s.rev + 1 }));
      const title = e.record?.title || '课堂回放';
      if (e.error) toast(`「${title}」的语音没转成文字：${e.error}`, { ms: 10000 });
      else toast(`「${title}」的课堂原话已转成文字（${e.count} 句），在回放里能看字幕、搜原话`, { ms: 8000, action: { label: '去看看', run: () => useStore.getState().set({ page: 'replay' }) } });
    }
    if (e?.type === 'asrNeeded') {
      toast(`下载语音组件（约 ${e.mb || 250} MB，只需一次）后，下课能自动把老师和学生说的话转成文字，AI 精析会更准`, {
        ms: 20000,
        action: { label: '下载', run: () => { void startAsrInstall().catch((err) => toast('没能开始下载：' + (err as Error).message)); } },
      });
    }
  });
  void useAsr.getState().load();
}
