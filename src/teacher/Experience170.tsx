// 1.9.0 体验改进：「这次更新了什么」导览卡、「帮我查查」免费自检面板、硬盘快满提醒条。
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { AlertTriangle, CheckCircle2, HardDrive, Loader2, Search, Sparkles, X, XCircle } from 'lucide-react';
import { host } from '../lib/host';
import { useStore } from '../lib/store';
import { openAccount, useAccount } from '../account/account';
import { openDeliverDrawer } from './AfterClassDeliver';
import '../styles/experience.css';

export const WHATS_NEW_VERSION = '1.9.0';

type Go = () => void;
const page = (p: string): Go => () => useStore.getState().set({ page: p } as never);
export const WHATS_NEW: { title: string; text: string; go: Go }[] = [
  { title: 'AI 录像分析根治 300 秒超时 + 独立模型切换 + 重跑联动刷新长图', text: '看画面全面提速（缩图降批、流式空闲计时、失败拆半与断点续跑，部分帧失败也能保底出小结）；可单独给「录像看图」和「精析/总结」换模型；重分析成功后自动更新发家长长图与内容（已手改评语则保留不覆盖），原地可展开完整精析。', go: page('replay') },
  { title: '画笔手感大升级：不误弹文字、E/B 往返橡皮、10 语义色 + 自定义取色', text: '教师浮层常驻「课件 ↔ 黑板」互切（Alt+B 也行）；画笔与图形模式不再误判双击唤出文字框；手写笔侧键/按 E 往返切换橡皮与上一支笔；10 色高对比笔色 + 自定义 #hex 取色；文字工具单击永远新建独立文本框，彻底允许重叠。', go: page('console') },
  { title: '圆心定圆 & 切点找圆 + 磁场默认去圈 + 12 种立体物理原理图', text: '画圆新增「圆心定圆」「切点找圆（先钉粒子入射切点，鼠标即圆心）」与圆心 O / 轨迹圆弧裁剪；磁场 ×/· 默认去掉外圆圈；物理器材库新增「原理与仪器」12 种高清矢量立体图（示波器、电动机、磁电式电流表、速度选择器、质谱仪、回旋加速器、磁流体发电机、霍尔元件、光电效应、氢原子能级、交流发电机、电磁流量计）。', go: page('console') },
  { title: 'PPT 首屏秒开边转边看 + 极速预览 + 课前静默预缓存', text: '打开 PPT 优先插队、第 1 页落盘即刻上屏（剩余页后台边转边推、写字不丢笔迹）；加载条支持「极速模式先看」；资料库显示已缓存小绿点，目录一键「提前缓存」并在空闲时段自动预热近期课件。', go: page('console') },
  { title: '学生端一键左右分屏 + PPT/文档原地贴图与无闪框选搬运', text: '学生界面一键切换「课件+黑板」「双课件并排」「同课件双页对照」，中间 6px 分割线可拖比例，画笔落哪边写哪边；PPT/PDF/Word 可直接 Ctrl+V 贴图不强切黑板，按 Ctrl+Shift+C 页内无闪框选复制到另一页粘贴。', go: page('console') },
  { title: '「发家长」杜绝请假空占位 + 最近文件「按学生」只看真实课件', text: '没上成课的排课不再在「发家长」生成占位卡片，课表支持点「今日请假」单日跳过并保留循环排课；资料库「最近 → 某学生」只显示给这位学生真实打开过的课件与日期，不再混入反馈长图和板书。', go: () => openDeliverDrawer() },
];

/* ── 这次更新了什么 ─────────────────────────── */
export const useWhatsNew = create<{ open: boolean; checked: boolean; autoTest: boolean }>(() => ({ open: false, checked: false, autoTest: false }));
export const openWhatsNew = () => useWhatsNew.setState({ open: true });
/** 测试里开启自动弹出检查（默认测试环境不自动弹，避免遮挡既有桌面用例；登录遮罩关掉后照真机时机弹） */
export const enableWhatsNewAuto = () => useWhatsNew.setState({ checked: false, autoTest: true });
export async function checkWhatsNew(show = !host.test) {
  const acc = useAccount.getState();
  if (!host.electron || host.role !== 'teacher' || !acc.checked || acc.panel) return false;
  useWhatsNew.setState({ checked: true });
  try {
    const s = await host.call<{ version: string; seen: string }>('whatsNew.state');
    if (s && s.seen !== WHATS_NEW_VERSION && show) { useWhatsNew.setState({ open: true }); return true; }
  } catch { /* 忽略 */ }
  return false;
}

export function WhatsNew() {
  const { open, checked, autoTest } = useWhatsNew();
  const acc = { checked: useAccount((s) => s.checked), panel: useAccount((s) => s.panel) };
  // 只在登录页关掉以后再判断，绝不和登录页同时弹；自动化测试默认不自弹，除非测试显式打开 autoTest
  useEffect(() => {
    if (checked || !host.electron || host.role !== 'teacher' || !acc.checked || acc.panel) return;
    if (host.test && !autoTest) { useWhatsNew.setState({ checked: true }); return; }
    void checkWhatsNew(true);
  }, [checked, autoTest, acc.checked, acc.panel]);
  if (!open || acc.panel) return null;
  const close = () => { useWhatsNew.setState({ open: false }); void host.call('whatsNew.seen', WHATS_NEW_VERSION).catch(() => {}); };
  return <div className="xp-back" role="dialog" aria-label="这次更新了什么" data-qa="whats-new">
    <div className="xp-card">
      <h3><Sparkles size={17} />玲珑课堂 1.9.0 · 这次更新了什么<button className="xp-x" aria-label="关闭" onClick={close}><X size={15} /></button></h3>
      <ol>{WHATS_NEW.map((x, i) => <li key={i}><div><b>{x.title}</b><p>{x.text}</p></div><button data-qa={'wn-go-' + i} onClick={() => { close(); x.go(); }}>去看看</button></li>)}</ol>
      <div className="xp-b"><span>以后在「帮助 → 关于与更新」里还能再看</span><button className="pri" data-qa="wn-ok" onClick={close}>知道了</button></div>
    </div>
  </div>;
}

/* ── 帮我查查 ─────────────────────────────── */
type Item = { id: string; title: string; level: 'ok' | 'warn' | 'bad'; detail: string; advice: string; action?: string; pct?: number };
type Report = { at: number; ok: boolean; items: Item[] };
export const useSelfCheck = create<{ open: boolean; busy: boolean; report: Report | null; error: string }>(() => ({ open: false, busy: false, report: null, error: '' }));
export async function runSelfCheck() {
  useSelfCheck.setState({ busy: true, error: '' });
  try { useSelfCheck.setState({ report: await host.call<Report>('ai.diagnose'), busy: false }); }
  catch (e) { useSelfCheck.setState({ busy: false, error: (e as Error).message }); }
}
export function openSelfCheck() { useSelfCheck.setState({ open: true, report: null }); void runSelfCheck(); }

/** 出错条上的「帮我查查」按钮 */
export function CheckButton({ small }: { small?: boolean }) {
  if (!host.electron) return null;
  return <button className={'xp-check-btn' + (small ? ' sm' : '')} data-qa="self-check-btn" data-tip="免费检查账号、网络、余额、档位，不花钱" onClick={openSelfCheck}><Search size={12} />帮我查查</button>;
}

const ICON = { ok: <CheckCircle2 size={15} />, warn: <AlertTriangle size={15} />, bad: <XCircle size={15} /> };
const LEVEL = { ok: '正常', warn: '需留意', bad: '需处理' };
export function SelfCheck() {
  const { open, busy, report, error } = useSelfCheck();
  if (!open) return null;
  const close = () => useSelfCheck.setState({ open: false });
  const act = (a: string) => {
    if (a === 'tier') { close(); useStore.getState().set({ aiOpen: true }); setTimeout(() => dispatchEvent(new Event('cs-ai-settings')), 50); }
    else if (a === 'account' || a === 'topup') { close(); openAccount(); }
    else if (a === 'warmup') void host.call('agents.warmupRun', { force: true }).then(() => setTimeout(() => void runSelfCheck(), 600)).catch(() => {});
  };
  const label: Record<string, string> = { account: '去登录', tier: '去改档位', topup: '去充值', warmup: '立即准备' };
  return <div className="xp-back" role="dialog" aria-label="帮我查查" data-qa="self-check">
    <div className="xp-card xp-sc">
      <h3><Search size={16} />帮我查查（免费，不花钱）<button className="xp-x" aria-label="关闭" onClick={close}><X size={15} /></button></h3>
      {busy && <p className="xp-dim"><Loader2 size={13} className="spin" />正在逐项检查，十几秒内就好…</p>}
      {error && <p className="xp-bad">检查没做完：{error}</p>}
      {report && <>
        <p className={report.ok ? 'xp-good' : 'xp-dim'}>{report.ok ? '全部正常。要是 AI 还出错，多半是网络抖了一下，稍等再试。' : '下面标黄、标红的照着建议处理就好。'}</p>
        <ul>{report.items.map((x) => <li key={x.id} className={'lv-' + x.level} data-qa={'sc-' + x.id} data-level={x.level}>
          <span className="xp-ico">{ICON[x.level]}</span>
          <div><b>{x.title}<em>{LEVEL[x.level]}</em></b><p>{x.detail}</p><p className="xp-adv">{x.advice}</p>
            {x.level === 'warn' && x.id === 'warmup' && x.pct !== undefined && <div className="xp-bar"><i style={{ width: Math.max(4, x.pct) + '%' }} /></div>}</div>
          {x.action && <button data-qa={'sc-act-' + x.action} onClick={() => act(x.action!)}>{label[x.action] || '去处理'}</button>}
        </li>)}</ul>
      </>}
      <div className="xp-b"><button disabled={busy} onClick={() => void runSelfCheck()}>再查一次</button><button className="pri" onClick={close}>关闭</button></div>
    </div>
  </div>;
}

/* ── 硬盘快满提醒 ─────────────────────────── */
type Disk = { message: string; why: string };
export function DiskBanner() {
  const [d, setD] = useState<Disk | null>(null);
  useEffect(() => {
    if (!host.electron || host.role !== 'teacher') return;
    void host.call<Disk | null>('disk.status').then((v) => v && setD(v)).catch(() => {});
    return host.onEvent((e) => { if (e?.type === 'diskLow' && e.disk) setD(e.disk); });
  }, []);
  if (!d) return null;
  const dismiss = () => { setD(null); if (d.why !== 'record') void host.call('disk.dismiss').catch(() => {}); };
  return <div className="xp-disk" role="status" data-qa="disk-low"><HardDrive size={14} /><span>{d.message}</span><button data-qa="disk-dismiss" onClick={dismiss}>{d.why === 'record' ? '知道了' : '今天不再提醒'}</button></div>;
}
