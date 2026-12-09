// 自定义取色：系统取色器 + #hex 输入 + 最近用过的 4 个自定义色（本机 localStorage）。
// 工具栏「+」和选中笔迹的「线条颜色」共用这一块。
import { useState } from 'react';
import { loadCustomColors, normalizeHex, rememberCustomColor } from '../lib/palette';

export function CustomColorPicker({ color, onPick }: { color: string; onPick: (hex: string) => void }) {
  const [recent, setRecent] = useState(loadCustomColors);
  const current = normalizeHex(color) ?? recent[0] ?? '#e0352b';
  const [text, setText] = useState(current);
  const pick = (v: string) => { const hex = normalizeHex(v); if (!hex) return; setRecent(rememberCustomColor(hex)); setText(hex); onPick(hex); };
  return (
    <div className="cc-pick" onKeyDown={(e) => e.stopPropagation()}>
      <div className="cc-pick-row">
        {/* 系统取色器拖动时会连续触发 input：只预览输入框，松手（change）才真正换色，避免一次取色记一堆最近色 */}
        <input type="color" aria-label="打开取色器" value={normalizeHex(text) ?? current} onInput={(e) => setText(e.currentTarget.value)} onChange={(e) => pick(e.currentTarget.value)} />
        <input className="cc-pick-hex num" value={text} maxLength={7} spellCheck={false} aria-label="十六进制颜色" placeholder="#rrggbb"
          onChange={(e) => setText(e.target.value)} onBlur={() => { if (normalizeHex(text) && normalizeHex(text) !== normalizeHex(color)) pick(text); }}
          onKeyDown={(e) => { if (e.key === 'Enter') pick(text); }} />
        <button className="cc-pick-ok" disabled={!normalizeHex(text)} onClick={() => pick(text)}>用这个色</button>
      </div>
      {recent.length > 0 && <div className="cc-pick-recent" aria-label="最近的自定义色">
        <span>最近</span>
        {recent.map((c) => <button key={c} className={normalizeHex(color) === c ? 'on' : ''} style={{ background: c }} onClick={() => pick(c)} aria-label={'自定义色 ' + c} data-tip={c} />)}
      </div>}
      <p className="cc-pick-note">自定义色按原样显示，不随黑板深浅变色</p>
    </div>
  );
}
