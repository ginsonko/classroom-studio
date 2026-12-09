import { useEffect, useRef, useState } from 'react';
import { Copy, FlipHorizontal2, Plus, RefreshCw, RotateCcw, RotateCw, Sigma, Trash2, X } from 'lucide-react';
import { PEN_COLORS, useStore } from '../../lib/store';
import { normalizeHex } from '../../lib/palette';
import { CustomColorPicker } from '../../ui/CustomColor';
import { cleanArc, isRoundCircle } from '../../ink/circle';
import type { Author, Stroke } from '../../lib/types';
import { duplicateStroke, flipImage, turnImage, withObject } from '../../ink/geometry';
import { libOfKind, OBJECT_CATALOG, OBJECT_LIBS, updateObject, type PropSpec } from '../catalog';
import type { PhysObj } from '../model';
import { hasInk, useFormula } from '../../ink/FormulaSheet';
import '../../styles/objects.css';

function Numeric({ value, field, onCommit }: { value: number; field: PropSpec; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const cancelled = useRef(false);
  useEffect(() => setText(String(Number(value.toPrecision(8)))), [value]);
  const commit = () => { if (cancelled.current) { cancelled.current = false; setText(String(value)); return; } const n = Number(text); if (text.trim() && Number.isFinite(n)) { const v = Math.max(field.min ?? -Infinity, Math.min(field.max ?? Infinity, n)); if (v !== value) onCommit(v); setText(String(v)); } else setText(String(value)); };
  return <label className="obj-field"><span>{field.label}</span><div><input type="number" value={text} min={field.min} max={field.max} step={field.step ?? .1} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { cancelled.current = true; setText(String(value)); e.currentTarget.blur(); } }} /><small>{field.unit}</small></div></label>;
}

function TextProp({ value, field, onCommit }: { value: string; field: PropSpec; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value), cancelled = useRef(false);
  useEffect(() => setText(value), [value]);
  return <label className="obj-field obj-label"><span>{field.label}</span><input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onBlur={() => { if (cancelled.current) { cancelled.current = false; setText(value); } else if (text !== value) onCommit(text); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur(); } }} /></label>;
}

/**
 * 选中单个正圆时：标出圆心 O、只画一段圆弧（粒子在磁场里的偏转轨迹）。
 * 圆弧角度按课本：0° 向右、逆时针为正；比如从正下方入射、向右偏转四分之一圈填 270 → 360。
 */
function CircleProps({ stroke, onChange }: { stroke: Stroke; onChange: (patch: Partial<Stroke>) => void }) {
  const arc = stroke.arc;
  const setArc = (a0: number, a1: number) => onChange({ arc: cleanArc(a0, a1) });
  return <>
    <div className="obj-section">圆心与圆弧</div>
    <label className="obj-check"><input type="checkbox" checked={!!stroke.showCenter} onChange={(e) => onChange({ showCenter: e.target.checked })} />标出圆心 O{arc ? '（带两端半径虚线）' : ''}</label>
    <label className="obj-check"><input type="checkbox" checked={!!arc} onChange={(e) => onChange({ arc: e.target.checked ? [0, 180] : undefined })} />只画一段圆弧（偏转轨迹）</label>
    {arc && <div className="obj-arc">
      <Numeric value={arc[0]} field={{ key: 'a0', label: '起始角', unit: '°', min: -720, max: 720, step: 15 }} onCommit={(v) => setArc(v, arc[1])} />
      <Numeric value={arc[1]} field={{ key: 'a1', label: '终止角', unit: '°', min: -720, max: 720, step: 15 }} onCommit={(v) => setArc(arc[0], v)} />
    </div>}
    {arc && <p className="obj-hint">0° 向右、逆时针为正（90° 朝上）。起止角相差 360° 就是整圆。</p>}
  </>;
}

export function SelectionEditor({ ikey, strokes, actor = 'teacher', onClose, onSelection }: { ikey: string; strokes: Stroke[]; actor?: Author; onClose: () => void; onSelection?: (ids: string[]) => void }) {
  const single = strokes.length === 1 ? strokes[0] : null, object = single?.obj;
  const edit = useStore((s) => s.editInk);
  const [label, setLabel] = useState(object?.label ?? single?.text ?? '');
  useEffect(() => setLabel(object?.label ?? single?.text ?? ''), [single?.id, object?.label, single?.text]);
  const images = strokes.filter((s) => s.tool === 'image'), allImages = images.length === strokes.length;
  const [picking, setPicking] = useState(false);
  // 选中的笔迹都是同一个自定义色（#hex）时，「+」按钮显示这个颜色
  const customColor = strokes.length && strokes.every((s) => s.color === strokes[0].color) && !PEN_COLORS.some((c) => c.id === strokes[0].color) ? normalizeHex(strokes[0].color) : null;
  const circle = !!single && isRoundCircle(single);
  const update = (patch: Partial<PhysObj>) => { if (single && object) edit(ikey, { upsert: [withObject(single, updateObject(object, patch))] }, actor); };
  const setLabelValue = () => { if (object) { if (label !== (object.label ?? '')) update({ label }); } else if (single && ['text', 'force', 'axes'].includes(single.tool) && label !== single.text) edit(ikey, { upsert: [{ ...single, text: label }] }, actor); };
  if (!strokes.length) return null;
  return <section className="obj-inspector" aria-label="选中内容属性" onKeyDown={(e) => e.stopPropagation()}>
    <header><b>{object ? OBJECT_CATALOG[object.kind].name : `已选 ${strokes.length} 项`}</b><span>可撤销编辑</span><button onClick={onClose} aria-label="关闭属性"><X size={15} /></button></header>
    <div className="obj-editor-scroll">
      {(object || (single && !single.tex && ['text', 'force', 'axes'].includes(single.tool))) && <label className="obj-field obj-label"><span>{object ? '符号 / 名称' : single?.tool === 'axes' ? '坐标标签 x,y' : '文字 / 符号'}</span><input value={label} maxLength={200} placeholder="如 m₁、A、F_N" onChange={(e) => setLabel(e.target.value)} onBlur={setLabelValue} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>}
      {object && <><div className="obj-section">画面尺寸与方向</div>
        <Numeric value={object.w * 100} field={{ key: 'w', label: '宽度', unit: '%页宽', min: .8, max: 400, step: 1 }} onCommit={(v) => update({ w: v / 100 })} />
        <Numeric value={object.h * 100} field={{ key: 'h', label: '高度', unit: '%页宽', min: .8, max: 400, step: 1 }} onCommit={(v) => update({ h: v / 100 })} />
        <Numeric value={object.rot * 180 / Math.PI} field={{ key: 'rot', label: '旋转', unit: '°', step: 15 }} onCommit={(v) => update({ rot: v * Math.PI / 180 })} />
        {OBJECT_CATALOG[object.kind].fields.length > 0 && <div className="obj-section">{OBJECT_LIBS.find((x) => x.id === libOfKind(object.kind))!.params}</div>}
        {OBJECT_CATALOG[object.kind].fields.map((f) => f.type === 'text' ? <TextProp key={f.key + object.id} value={String(object.props[f.key] ?? '')} field={f} onCommit={(v) => update({ props: { ...object.props, [f.key]: v } })} /> : f.type === 'boolean' ? <label key={f.key} className="obj-check"><input type="checkbox" checked={object.props[f.key] === true} onChange={(e) => update({ props: { ...object.props, [f.key]: e.target.checked } })} />{f.label}</label> : <Numeric key={f.key} value={Number(object.props[f.key] ?? OBJECT_CATALOG[object.kind].props[f.key] ?? 0)} field={f} onCommit={(v) => update({ props: { ...object.props, [f.key]: v } })} />)}
      </>}
      {images.length > 0 && <><div className="obj-section">图片方向</div>
        <div className="obj-turns">
          <button onClick={() => edit(ikey, { upsert: images.map((s) => turnImage(s, -1)) }, actor)} data-tip="向左转 90°"><RotateCcw size={14} />左转</button>
          <button onClick={() => edit(ikey, { upsert: images.map((s) => turnImage(s, 1)) }, actor)} data-tip="向右转 90°"><RotateCw size={14} />右转</button>
          <button onClick={() => edit(ikey, { upsert: images.map((s) => turnImage(turnImage(s, 1), 1)) }, actor)} data-tip="倒着拍的照片点这个"><RefreshCw size={14} />倒转</button>
          <button onClick={() => edit(ikey, { upsert: images.map(flipImage) }, actor)} data-tip="左右镜像"><FlipHorizontal2 size={14} />翻转</button>
        </div>
        {images.some((s) => s.rot || s.flip) && <button className="obj-turn-reset" onClick={() => edit(ikey, { upsert: images.map((s) => ({ ...s, rot: undefined, flip: undefined })) }, actor)}>恢复原样</button>}
        <p className="obj-hint">也可以拖选择框上方的圆点自由旋转，按住 Shift 每次转 15°。</p>
      </>}
      {circle && single && <CircleProps stroke={single} onChange={(patch) => edit(ikey, { upsert: [{ ...single, ...patch }] }, actor)} />}
      {!allImages && <><div className="obj-section">线条颜色</div><div className="obj-colors">{PEN_COLORS.map((c) => <button key={c.id} aria-label={'改为' + c.name + '色'} title={c.name} style={{ background: c.dark }} className={strokes.every((s) => s.color === c.id) ? 'on' : ''} onClick={() => edit(ikey, { upsert: strokes.map((s) => ({ ...s, color: c.id })) }, actor)} />)}
        <button className={'obj-custom' + (customColor ? ' on' : '')} style={customColor ? { background: customColor } : undefined} aria-label="自定义颜色" title="自定义颜色" onClick={() => setPicking(!picking)}><Plus size={12} strokeWidth={2.6} /></button></div>
      {picking && <div className="obj-custom-pick"><CustomColorPicker color={customColor ?? strokes[0].color} onPick={(hex) => edit(ikey, { upsert: strokes.map((s) => ({ ...s, color: hex })) }, actor)} /></div>}
      {!object && <Numeric value={single?.size ?? 3} field={{ key: 'size', label: '粗细', min: .4, max: 80, step: .1 }} onCommit={(v) => edit(ikey, { upsert: strokes.map((s) => ({ ...s, size: v })) }, actor)} />}</>}
    </div>
    <div className="obj-actions"><button onClick={() => { const copies = strokes.map((s) => ({ ...duplicateStroke(s), author: actor })); edit(ikey, { upsert: copies }, actor); onSelection?.(copies.map((s) => s.id)); }}><Copy size={14} />复制</button>{object && <button onClick={() => update({ rot: 0 })}><RotateCcw size={14} />转正</button>}{actor === 'teacher' && (single?.tex || hasInk(strokes)) && <button className="obj-fx" onClick={() => { useFormula.getState().open({ ikey, ids: strokes.map((s) => s.id), actor }); onClose(); }}><Sigma size={14} />{single?.tex ? '修改公式' : '识别公式'}</button>}<button className="danger" onClick={() => { edit(ikey, { remove: strokes.map((s) => s.id) }, actor); onSelection?.([]); onClose(); }}><Trash2 size={14} />删除</button></div>
    {object && libOfKind(object.kind) === 'physics' && <footer>参数保存为器材数据。静态板书不运行物理仿真。</footer>}
  </section>;
}
