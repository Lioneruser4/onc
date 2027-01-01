import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Move,
  Pickaxe,
} from 'lucide-react';
import type { HudPreferences, WidgetPos } from '../game/hudPrefs';
import { screenDeltaToGame, screenToGamePercent } from '../game/screen';

interface TouchPadProps {
  prefs: HudPreferences;
  editing: boolean;
  breakLabel?: string;
  placeLabel?: string;
  jumpLabel?: string;
  onUpdatePrefs: (patch: Partial<HudPreferences>) => void;
  onMove: (x: number, z: number) => void;
  onJump: (active: boolean) => void;
  onBreak: () => void;
  onPlace: () => void;
}

type DragTarget = 'movePos' | 'breakPos' | 'placePos' | 'jumpPos' | null;

export function TouchPad({
  prefs,
  editing,
  breakLabel = 'QIR',
  placeLabel = 'QOY',
  jumpLabel = 'TULLAN',
  onUpdatePrefs,
  onMove,
  onJump,
  onBreak,
  onPlace,
}: TouchPadProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const stickIdRef = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const dragRef = useRef<DragTarget>(null);

  const clampPct = (v: number): number => Math.max(8, Math.min(92, v));

  const startDrag = (target: DragTarget) => (e: React.PointerEvent) => {
    if (!editing) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = target;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent) => {
    if (!editing || !dragRef.current) return;
    const p = screenToGamePercent(e.clientX, e.clientY);
    const pos: WidgetPos = { x: clampPct(p.x), y: clampPct(p.y) };
    onUpdatePrefs({ [dragRef.current]: pos } as Partial<HudPreferences>);
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const updateStick = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    const raw = screenDeltaToGame(clientX - cx, clientY - cy);
    let dx = raw.x;
    let dy = raw.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setKnob({ x: dx, y: dy });
    onMove(dx / maxR, dy / maxR);
  };

  const setDir = (x: number, z: number) => onMove(x, z);
  const editRing = editing ? 'ring-2 ring-yellow-400 cursor-move' : '';

  return (
    <div
      className={`fixed inset-0 z-20 ${editing ? 'pointer-events-auto bg-black/25' : 'pointer-events-none'} select-none`}
      style={{ opacity: prefs.opacity }}
      onPointerMove={handleDragMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Movement Widget: Virtual Joystick OR D-Pad Buttons */}
      <div
        className={`pointer-events-auto fixed rounded-full ${editRing}`}
        style={{
          left: `${prefs.movePos.x}%`,
          top: `${prefs.movePos.y}%`,
          transform: `translate(-50%, -50%) scale(${prefs.padScale})`,
        }}
        onPointerDown={startDrag('movePos')}
      >
        {editing && (
          <div className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded bg-yellow-400 px-1.5 py-0.5 text-[10px] font-bold text-black whitespace-nowrap">
            <Move className="h-3 w-3" /> Hərəkət
          </div>
        )}

        {prefs.controlMode === 'joystick' ? (
          <div
            ref={baseRef}
            className="relative h-28 w-28 rounded-full border-2 border-white/30 bg-slate-900/50 shadow-lg flex items-center justify-center touch-none"
            onTouchStart={(e) => {
              if (editing) return;
              const t = e.changedTouches[0];
              if (!t) return;
              stickIdRef.current = t.identifier;
              updateStick(t.clientX, t.clientY);
            }}
            onTouchMove={(e) => {
              if (editing) return;
              for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (t.identifier === stickIdRef.current) {
                  updateStick(t.clientX, t.clientY);
                  break;
                }
              }
            }}
            onTouchEnd={(e) => {
              for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === stickIdRef.current) {
                  stickIdRef.current = null;
                  setKnob({ x: 0, y: 0 });
                  onMove(0, 0);
                }
              }
            }}
          >
            <div className="absolute h-16 w-16 rounded-full border border-white/15" />
            <div
              className="h-12 w-12 rounded-full bg-white/85 border-2 border-slate-900/40 shadow-md"
              style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
            />
          </div>
        ) : (
          <div className="grid grid-cols-3 grid-rows-3 gap-1.5 p-1 touch-none">
            <div />
            <button
              type="button"
              aria-label="İrəli"
              onTouchStart={(e) => {
                if (editing) return;
                e.preventDefault();
                setDir(0, -1);
              }}
              onTouchEnd={() => setDir(0, 0)}
              onMouseDown={() => !editing && setDir(0, -1)}
              onMouseUp={() => setDir(0, 0)}
              onMouseLeave={() => setDir(0, 0)}
              className="mc-btn flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/75 text-white"
            >
              <ArrowUp className="h-5 w-5" />
            </button>
            <div />

            <button
              type="button"
              aria-label="Sol"
              onTouchStart={(e) => {
                if (editing) return;
                e.preventDefault();
                setDir(-1, 0);
              }}
              onTouchEnd={() => setDir(0, 0)}
              onMouseDown={() => !editing && setDir(-1, 0)}
              onMouseUp={() => setDir(0, 0)}
              onMouseLeave={() => setDir(0, 0)}
              className="mc-btn flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/75 text-white"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="h-11 w-11 rounded-xl bg-black/25 border border-white/10" />
            <button
              type="button"
              aria-label="Sağ"
              onTouchStart={(e) => {
                if (editing) return;
                e.preventDefault();
                setDir(1, 0);
              }}
              onTouchEnd={() => setDir(0, 0)}
              onMouseDown={() => !editing && setDir(1, 0)}
              onMouseUp={() => setDir(0, 0)}
              onMouseLeave={() => setDir(0, 0)}
              className="mc-btn flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/75 text-white"
            >
              <ArrowRight className="h-5 w-5" />
            </button>

            <div />
            <button
              type="button"
              aria-label="Geri"
              onTouchStart={(e) => {
                if (editing) return;
                e.preventDefault();
                setDir(0, 1);
              }}
              onTouchEnd={() => setDir(0, 0)}
              onMouseDown={() => !editing && setDir(0, 1)}
              onMouseUp={() => setDir(0, 0)}
              onMouseLeave={() => setDir(0, 0)}
              className="mc-btn flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/75 text-white"
            >
              <ArrowDown className="h-5 w-5" />
            </button>
            <div />
          </div>
        )}
      </div>

      {/* Side-by-side Break Block Button (left of pair) */}
      <button
        type="button"
        aria-label="Blok Qır"
        className={`pointer-events-auto fixed flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-red-300/80 bg-gradient-to-b from-red-500/90 to-red-700/95 text-white shadow-xl active:scale-95 transition-transform ${editRing}`}
        style={{
          left: `${prefs.breakPos.x}%`,
          top: `${prefs.breakPos.y}%`,
          transform: `translate(-50%, -50%) scale(${prefs.buttonScale})`,
        }}
        onPointerDown={(e) => {
          if (editing) {
            startDrag('breakPos')(e);
            return;
          }
          // Single tap = single break (no touchstart + click double fire)
          e.preventDefault();
          onBreak();
        }}
      >
        <Pickaxe className="h-5 w-5" />
        <span className="text-[10px] font-bold tracking-wide leading-none">{breakLabel}</span>
      </button>

      {/* Side-by-side Place Block Button (right of pair) */}
      <button
        type="button"
        aria-label="Blok Qoy"
        className={`pointer-events-auto fixed flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-emerald-200/85 bg-gradient-to-b from-emerald-500/90 to-emerald-700/95 text-white shadow-xl active:scale-95 transition-transform ${editRing}`}
        style={{
          left: `${prefs.placePos.x}%`,
          top: `${prefs.placePos.y}%`,
          transform: `translate(-50%, -50%) scale(${prefs.buttonScale})`,
        }}
        onPointerDown={(e) => {
          if (editing) {
            startDrag('placePos')(e);
            return;
          }
          // Single tap = single block (no touchstart + click double fire)
          e.preventDefault();
          onPlace();
        }}
      >
        <Box className="h-5 w-5" />
        <span className="text-[10px] font-bold tracking-wide leading-none">{placeLabel}</span>
      </button>

      {/* Jump Button (centered cleanly below QIR & QOY — no fly button!) */}
      <button
        type="button"
        aria-label="Tullan"
        className={`pointer-events-auto fixed flex h-14 w-28 items-center justify-center gap-1.5 rounded-2xl border-2 border-yellow-300/80 bg-gradient-to-b from-amber-500/85 to-amber-600/95 text-white shadow-xl active:scale-95 transition-transform ${editRing}`}
        style={{
          left: `${prefs.jumpPos.x}%`,
          top: `${prefs.jumpPos.y}%`,
          transform: `translate(-50%, -50%) scale(${prefs.buttonScale})`,
        }}
        onPointerDown={startDrag('jumpPos')}
        onTouchStart={(e) => {
          if (editing) return;
          e.preventDefault();
          onJump(true);
        }}
        onTouchEnd={() => onJump(false)}
        onMouseDown={() => !editing && onJump(true)}
        onMouseUp={() => onJump(false)}
        onMouseLeave={() => onJump(false)}
      >
        <ArrowUp className="h-5 w-5" />
        <span className="text-xs font-bold tracking-wide">{jumpLabel}</span>
      </button>
    </div>
  );
}
