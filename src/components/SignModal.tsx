import { useState } from 'react';
import { Type, X } from 'lucide-react';
import type { SignRecord } from '../game/economy';

interface SignModalProps {
  initial?: SignRecord | null;
  coords: { wx: number; wy: number; wz: number };
  onSave: (data: { text: string; size: 'sm' | 'md' | 'lg'; color: string; bgColor: string }) => void;
  onClose: () => void;
}

const TEXT_COLORS = ['#ffffff', '#facc15', '#ef4444', '#22c55e', '#38bdf8', '#111827'];
const BG_COLORS = ['#3b2410', '#111827', '#7f1d1d', '#14532d', '#1e3a8a', '#f5f0e1'];

export function SignModal({ initial, onSave, onClose }: SignModalProps) {
  const [text, setText] = useState(initial?.text || 'Buraya Saldırma! Evi Klan Koruyur');
  const [size, setSize] = useState<'sm' | 'md' | 'lg'>(initial?.size || 'md');
  const [color, setColor] = useState(initial?.color || '#facc15');
  const [bgColor, setBgColor] = useState(initial?.bgColor || '#3b2410');

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div className="mc-panel w-full max-w-sm rounded-xl p-4 space-y-3 text-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/15 pb-2">
          <div className="flex items-center gap-2">
            <Type className="h-4 w-4 text-amber-300" />
            <h2 className="font-pixel text-xs text-yellow-300">TABELA YAZISI</h2>
          </div>
          <button type="button" onClick={onClose} className="mc-btn flex h-7 w-7 items-center justify-center rounded-md cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live preview */}
        <div
          className="rounded-lg border-2 border-black/50 p-3 text-center font-bold break-words"
          style={{
            backgroundColor: bgColor,
            color,
            fontSize: size === 'sm' ? '11px' : size === 'lg' ? '16px' : '13px',
          }}
        >
          {text || 'Yazı...'}
        </div>

        <textarea
          rows={2}
          maxLength={64}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Məs: Buraya Saldırma, Evi XM Klanı Koruyur"
          className="w-full rounded-lg bg-black/40 border border-white/20 p-2 text-xs text-white outline-none focus:border-yellow-400 resize-none"
        />

        {/* Size */}
        <div className="space-y-1">
          <span className="text-[11px] text-white/70">Ölçü:</span>
          <div className="grid grid-cols-3 gap-1.5">
            {([['sm', 'Kiçik'], ['md', 'Orta'], ['lg', 'Böyük']] as const).map(([s, label]) => (
              <button
                key={s}
                type="button"
                onClick={() => setSize(s)}
                className={`rounded-md py-1.5 text-xs font-semibold border cursor-pointer ${
                  size === s ? 'bg-yellow-400/20 border-yellow-400 text-yellow-300' : 'bg-white/5 border-white/15 text-white/75'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Text color */}
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-white/70">Yazı rəngi:</span>
          <div className="flex gap-1.5">
            {TEXT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                className={`h-6 w-6 rounded-full border-2 cursor-pointer ${color === c ? 'border-white scale-110' : 'border-white/20'}`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        {/* Background color */}
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-white/70">Fon rəngi:</span>
          <div className="flex gap-1.5">
            {BG_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setBgColor(c)}
                className={`h-6 w-6 rounded-md border-2 cursor-pointer ${bgColor === c ? 'border-yellow-400 scale-110' : 'border-white/20'}`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onSave({ text: text.trim().slice(0, 64) || 'Tabela', size, color, bgColor })}
          className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2 text-xs font-bold text-white cursor-pointer"
        >
          Tabelanı Yadda Saxla
        </button>
      </div>
    </div>
  );
}
