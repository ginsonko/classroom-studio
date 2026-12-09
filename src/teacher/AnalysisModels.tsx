import { useEffect, useState } from 'react';
import { ModelPicker } from '../ui/ModelPicker';
import { ai } from '../lib/ai';
import { host } from '../lib/host';
import { toast } from '../lib/toast';
import '../styles/analysis.css';

/** 回放页的快速设置和下课后设置使用相同配置，不另存一套模型。 */
export function AnalysisModels() {
  const [settings, setSettings] = useState({ analysisVisionModel: '', analysisTextModel: '' });
  const [global, setGlobal] = useState({ model: '', visionModel: '' });
  useEffect(() => { void Promise.all([host.call<typeof settings>('settings'), ai.config()]).then(([s, c]) => { setSettings(s); setGlobal(c); }).catch(e => toast(e.message)); }, []);
  const change = async (key: keyof typeof settings, value: string) => {
    try { const s = await host.call<typeof settings>('setSettings', { [key]: value }); setSettings(s); }
    catch (e) { toast('模型设置未保存：' + (e as Error).message); }
  };
  return <details className="analysis-models" data-qa="analysis-models">
    <summary title="点击切换分析模型">分析模型 · 看画面：{settings.analysisVisionModel || global.visionModel || global.model || '未设置'} · 精析：{settings.analysisTextModel || global.model || '未设置'}</summary>
    <div className="analysis-model-grid">
      <label>录像看画面模型<ModelPicker value={settings.analysisVisionModel || ''} onChange={v => void change('analysisVisionModel', v)} placeholder="跟随全局 AI 设置" /></label>
      <label>精析与总结模型<ModelPicker value={settings.analysisTextModel || ''} onChange={v => void change('analysisTextModel', v)} placeholder="跟随全局 AI 设置" /></label>
    </div><small>留空则跟随全局 AI 设置；切换后在下次分析时生效。</small>
  </details>;
}
