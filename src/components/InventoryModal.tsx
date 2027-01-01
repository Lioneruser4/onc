import { Coins, Package, X } from 'lucide-react';
import { ITEMS, type ItemId, type PlayerEconomy } from '../game/economy';

interface InventoryModalProps {
  economy: PlayerEconomy;
  onClose: () => void;
}

const ORDER: ItemId[] = ['diamond', 'gold', 'silver', 'wheat', 'carrot', 'potato', 'chest', 'big_chest', 'locked_door', 'hard_stone', 'sign', 'clan_flag'];

export function InventoryModal({ economy, onClose }: InventoryModalProps) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div
        className="mc-panel modal-scroll w-full max-w-lg rounded-xl p-4 space-y-3 text-white max-h-full overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/15 pb-2.5">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-amber-400" />
            <h2 className="font-pixel text-xs sm:text-sm text-amber-300">ENVANTER</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 rounded-md bg-yellow-500/15 border border-yellow-400/40 px-2.5 py-1 text-xs font-mono-hud font-bold text-yellow-300">
              <Coins className="h-3.5 w-3.5" /> ${economy.coins}
            </span>
            <button type="button" onClick={onClose} className="mc-btn flex h-7 w-7 items-center justify-center rounded-md cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {ORDER.map((id) => {
            const meta = ITEMS[id];
            const qty = economy.bag[id] ?? 0;
            return (
              <div
                key={id}
                className={`flex flex-col items-center gap-0.5 rounded-lg border p-2.5 text-center ${
                  qty > 0 ? 'bg-white/8 border-white/20' : 'bg-black/30 border-white/10 opacity-50'
                }`}
              >
                <span className="text-base font-bold leading-none" style={{ color: meta.color }}>
                  {meta.emoji}
                </span>
                <span className="text-[11px] font-semibold text-white/90 leading-tight">{meta.name}</span>
                <span className="font-mono-hud text-xs font-bold text-yellow-300">{qty}</span>
              </div>
            );
          })}
        </div>

        <p className="text-[11px] text-white/55 text-center">
          Altın, gümüş ve ürünler madenden ve tarımdan toplanır. Satmak için Market'i kullan.
        </p>
      </div>
    </div>
  );
}
