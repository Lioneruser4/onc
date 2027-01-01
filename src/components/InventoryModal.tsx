import { Coins, Package, X } from 'lucide-react';
import { ITEMS, type ItemId, type PlayerEconomy } from '../game/economy';

interface InventoryModalProps {
  economy: PlayerEconomy;
  onClose: () => void;
}

export function InventoryModal({ economy, onClose }: InventoryModalProps) {
  const itemIds = Object.keys(ITEMS) as ItemId[];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div
        className="mc-panel w-full max-w-md rounded-xl p-4 space-y-3 text-white max-h-[90dvh] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/15 pb-2.5">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-amber-400" />
            <h2 className="font-pixel text-xs sm:text-sm text-yellow-300">INVENTORY</h2>
          </div>
          <button type="button" onClick={onClose} className="mc-btn flex h-7 w-7 items-center justify-center rounded-md cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-yellow-400/30 bg-yellow-500/10 px-3 py-2 text-sm font-bold text-yellow-300">
          <Coins className="h-4 w-4" />
          {economy.coins} coins
        </div>

        <div className="grid grid-cols-2 gap-2">
          {itemIds.map((id) => {
            const item = ITEMS[id];
            return (
              <div key={id} className="flex items-center justify-between rounded-lg border border-white/10 bg-black/30 px-3 py-2">
                <span className="flex min-w-0 items-center gap-2 text-xs font-semibold" style={{ color: item.color }}>
                  <span>{item.emoji}</span>
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="ml-2 shrink-0 font-mono-hud text-sm font-bold text-white">{economy.bag[id] ?? 0}</span>
              </div>
            );
          })}
        </div>

        <p className="text-center text-[10px] text-white/55">Mined ores and harvested crops are stored here.</p>
      </div>
    </div>
  );
}
