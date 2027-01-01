import { Package, X } from 'lucide-react';
import { ITEMS, type ChestSlots, type ItemId } from '../game/economy';

interface ChestModalProps {
  chestKey: string;
  slots: ChestSlots;
  bag: Record<ItemId, number>;
  onDeposit: (itemId: ItemId, qty: number) => void;
  onWithdraw: (slotIndex: number) => void;
  onClose: () => void;
}

export function ChestModal({ slots, bag, onDeposit, onWithdraw, onClose }: ChestModalProps) {
  const bagItems = (Object.keys(ITEMS) as ItemId[]).filter((id) => (bag[id] ?? 0) > 0);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div className="mc-panel w-full max-w-lg rounded-xl p-4 space-y-3 text-white max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/15 pb-2.5">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-amber-400" />
            <h2 className="font-pixel text-xs sm:text-sm text-amber-300">SANDIQ ({slots.length} YER)</h2>
          </div>
          <button type="button" onClick={onClose} className="mc-btn flex h-7 w-7 items-center justify-center rounded-md cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 20 Stackable Slots Grid (5 x 4) */}
        <div className="grid grid-cols-5 gap-1.5">
          {slots.map((slot, idx) => {
            const meta = slot ? ITEMS[slot.itemId] : null;
            return (
              <button
                key={idx}
                type="button"
                disabled={!slot}
                onClick={() => onWithdraw(idx)}
                title={slot && meta ? `${slot.qty} ${meta.name} (çıxarmaq üçün toxun)` : `Boş yer ${idx + 1}`}
                className={`relative h-12 sm:h-14 rounded-md border flex flex-col items-center justify-center transition-colors ${
                  slot
                    ? 'bg-amber-950/55 border-amber-500/45 hover:border-amber-300 cursor-pointer'
                    : 'bg-black/40 border-white/10 cursor-default'
                }`}
              >
                {slot && meta ? (
                  <>
                    <span className="text-xs font-bold leading-none" style={{ color: meta.color }}>
                      {meta.emoji}
                    </span>
                    <span className="text-[9px] text-white/75 truncate max-w-full px-1 mt-0.5">{meta.name}</span>
                    <span className="absolute right-1 bottom-0.5 font-mono-hud text-[10px] font-bold text-yellow-300 drop-shadow">
                      {slot.qty}
                    </span>
                  </>
                ) : (
                  <span className="text-[9px] text-white/15">{idx + 1}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Player's Bag to deposit items into chest */}
        <div className="border-t border-white/15 pt-2.5 space-y-1.5">
          <div className="text-[11px] font-semibold text-white/70">Çantan (sandığa qoymaq üçün toxun):</div>
          {bagItems.length === 0 ? (
            <div className="text-[11px] text-white/40 py-2 text-center">Çantan boşdur. Dağlarda gümüş və qızıl qaz!</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {bagItems.map((id) => {
                const meta = ITEMS[id];
                const qty = bag[id];
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onDeposit(id, qty)}
                    className="flex items-center gap-1.5 rounded-md bg-white/10 hover:bg-white/20 border border-white/15 px-2.5 py-1.5 text-xs cursor-pointer"
                  >
                    <span className="font-bold" style={{ color: meta.color }}>{meta.emoji}</span>
                    <span className="font-semibold text-white">{qty} {meta.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
