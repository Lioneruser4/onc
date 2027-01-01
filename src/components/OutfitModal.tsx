import { Palette, X } from 'lucide-react';
import type { AvatarColors } from '../voxel/avatar';

interface OutfitModalProps {
  colors: AvatarColors;
  playerName: string;
  clanName: string;
  onChange: (next: AvatarColors) => void;
  onSaveAndClose: () => void;
}

const SWATCHES: Array<{ key: keyof AvatarColors; label: string; presets: string[] }> = [
  {
    key: 'shirt',
    label: 'Köynək',
    presets: ['#1ea7b8', '#e53935', '#2e7d32', '#7e57c2', '#f59e0b', '#ec4899', '#1f2937', '#f3f4f6'],
  },
  {
    key: 'pants',
    label: 'Şalvar',
    presets: ['#2f4378', '#1f2937', '#4b5563', '#6d4c41', '#166534', '#991b1b', '#d97706', '#e5e7eb'],
  },
  {
    key: 'shoes',
    label: 'Ayaqqabı',
    presets: ['#454952', '#111827', '#7f1d1d', '#92400e', '#f8fafc', '#1d4ed8', '#047857', '#ca8a04'],
  },
  {
    key: 'hair',
    label: 'Saç',
    presets: ['#3b281c', '#18181b', '#7c4a2d', '#d4a359', '#b91c1c', '#e5e7eb', '#2563eb', '#9333ea'],
  },
  {
    key: 'skin',
    label: 'Dəri',
    presets: ['#f2cfb1', '#e0b38e', '#c99672', '#a87453', '#84553a', '#5c3a25'],
  },
];

export function OutfitModal({ colors, playerName, clanName, onChange, onSaveAndClose }: OutfitModalProps) {
  const setPart = (key: keyof AvatarColors, value: string) => {
    onChange({ ...colors, [key]: value });
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-4" onClick={onSaveAndClose}>
      <div
        className="mc-panel w-full max-w-lg rounded-xl p-5 text-white space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/15 pb-3">
          <div className="flex items-center gap-2">
            <Palette className="h-5 w-5 text-yellow-300" />
            <h2 className="font-pixel text-sm text-yellow-300">GEYİM &amp; RƏNGLƏ</h2>
          </div>
          <button
            type="button"
            onClick={onSaveAndClose}
            className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-4 items-center">
          {/* Live Interactive Blocky Minecraft Character Preview */}
          <div className="flex flex-col items-center justify-center rounded-xl bg-gradient-to-b from-sky-900/45 to-slate-900/75 border border-white/10 py-5 px-3 select-none">
            {clanName && (
              <div className="text-[11px] font-extrabold text-red-400 tracking-wide">
                [{clanName.toUpperCase()}]
              </div>
            )}
            <div className="text-xs font-bold text-white mb-3">{playerName}</div>

            {/* Crisp blocky avatar silhouette */}
            <div className="relative flex flex-col items-center">
              {/* Head */}
              <div
                className="relative h-14 w-14 border border-black/35 shadow-inner overflow-hidden"
                style={{ backgroundColor: colors.skin }}
              >
                {/* Hair top & fringe */}
                <div className="absolute inset-x-0 top-0 h-4" style={{ backgroundColor: colors.hair }} />
                <div className="absolute left-0 top-3.5 h-2 w-2" style={{ backgroundColor: colors.hair }} />
                <div className="absolute right-0 top-3.5 h-2 w-2" style={{ backgroundColor: colors.hair }} />
                {/* Eyes */}
                <div className="absolute left-2.5 top-7 h-2 w-3 bg-white flex justify-end">
                  <div className="h-2 w-1.5 bg-indigo-800" />
                </div>
                <div className="absolute right-2.5 top-7 h-2 w-3 bg-white flex justify-start">
                  <div className="h-2 w-1.5 bg-indigo-800" />
                </div>
                {/* Nose / mouth */}
                <div className="absolute left-1/2 -translate-x-1/2 top-9 h-1.5 w-3 bg-black/20" />
                <div className="absolute left-1/2 -translate-x-1/2 top-11 h-1.5 w-5 bg-black/25" />
              </div>

              {/* Torso + Arms */}
              <div className="flex items-start">
                <div className="flex flex-col border border-black/30">
                  <div className="h-6 w-5" style={{ backgroundColor: colors.shirt }} />
                  <div className="h-10 w-5" style={{ backgroundColor: colors.skin }} />
                </div>
                <div className="h-16 w-14 border border-black/35" style={{ backgroundColor: colors.shirt }} />
                <div className="flex flex-col border border-black/30">
                  <div className="h-6 w-5" style={{ backgroundColor: colors.shirt }} />
                  <div className="h-10 w-5" style={{ backgroundColor: colors.skin }} />
                </div>
              </div>

              {/* Legs + Shoes */}
              <div className="flex gap-0.5">
                <div className="flex flex-col border border-black/30">
                  <div className="h-12 w-6" style={{ backgroundColor: colors.pants }} />
                  <div className="h-3.5 w-6" style={{ backgroundColor: colors.shoes }} />
                </div>
                <div className="flex flex-col border border-black/30">
                  <div className="h-12 w-6" style={{ backgroundColor: colors.pants }} />
                  <div className="h-3.5 w-6" style={{ backgroundColor: colors.shoes }} />
                </div>
              </div>
            </div>
          </div>

          {/* Color Pickers & Swatches */}
          <div className="space-y-3">
            {SWATCHES.map((row) => (
              <div key={row.key} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white/85">{row.label}</span>
                  <label className="flex items-center gap-1.5 cursor-pointer text-[10px] font-mono-hud text-white/65">
                    <input
                      type="color"
                      value={colors[row.key]}
                      onChange={(e) => setPart(row.key, e.target.value)}
                      className="h-6 w-8 rounded border border-white/25 bg-transparent cursor-pointer"
                    />
                    {colors[row.key].toUpperCase()}
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {row.presets.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setPart(row.key, hex)}
                      className={`h-6 w-6 rounded-md border-2 cursor-pointer transition-transform hover:scale-110 ${
                        colors[row.key].toLowerCase() === hex.toLowerCase()
                          ? 'border-yellow-300 scale-110'
                          : 'border-white/25'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`${row.label} ${hex}`}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onSaveAndClose}
          className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2.5 text-xs font-bold text-white cursor-pointer"
        >
          Yadda Saxla və Bağla
        </button>
      </div>
    </div>
  );
}
