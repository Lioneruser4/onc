import { Coins, Pickaxe, Shield, ShoppingBag, X } from 'lucide-react';
import {
  ITEMS,
  SHOP_CATALOG,
  type ItemId,
  type PlayerEconomy,
  type ShopProduct,
} from '../game/economy';

interface MarketModalProps {
  economy: PlayerEconomy;
  onSell: (itemId: ItemId) => void;
  onBuy: (product: ShopProduct) => void;
  onClose: () => void;
}

export function MarketModal({ economy, onSell, onBuy, onClose }: MarketModalProps) {
  const sellables: ItemId[] = ['silver', 'gold', 'diamond', 'wheat', 'carrot', 'potato'];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div className="mc-panel w-full max-w-xl rounded-xl p-4 space-y-3 text-white max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/15 pb-2.5">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-emerald-400" />
            <h2 className="font-pixel text-xs sm:text-sm text-yellow-300">MARKET</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 rounded-md bg-yellow-500/15 border border-yellow-400/40 px-2 py-1 text-xs font-mono-hud font-bold text-yellow-300">
              <Coins className="h-3.5 w-3.5" /> ${economy.coins}
            </span>
            <span className="flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-400/40 px-2 py-1 text-xs font-mono-hud font-bold text-amber-300">
              Au {economy.bag.gold ?? 0}
            </span>
            <span className="flex items-center gap-1 rounded-md bg-sky-500/15 border border-sky-400/40 px-2 py-1 text-xs font-mono-hud font-bold text-sky-300">
              💎 {economy.bag.diamond ?? 0}
            </span>
            <button type="button" onClick={onClose} className="mc-btn flex h-7 w-7 items-center justify-center rounded-md cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sell mined ores */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-white/75">Mədən və Məhsul Satışı:</div>
          <div className="grid grid-cols-2 gap-2">
            {sellables.map((id) => {
              const meta = ITEMS[id];
              const count = economy.bag[id] ?? 0;
              return (
                <div key={id} className="flex items-center justify-between rounded-lg bg-white/5 border border-white/10 p-2.5">
                  <div>
                    <div className="text-xs font-bold" style={{ color: meta.color }}>
                      {count} × {meta.name}
                    </div>
                    <div className="text-[10px] text-white/60">${meta.sellPrice} / ədəd</div>
                  </div>
                  <button
                    type="button"
                    disabled={count <= 0}
                    onClick={() => onSell(id)}
                    className={`rounded-md px-2.5 py-1.5 text-[11px] font-bold ${
                      count > 0
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                        : 'bg-white/10 text-white/35 cursor-not-allowed'
                    }`}
                  >
                    Hamısını Sat
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Buy tools, swords, armor, items (cheap -> expensive) */}
        <div className="space-y-1.5 pt-1 border-t border-white/15">
          <div className="text-[11px] font-semibold text-white/75">Alət, Zireh &amp; Əşyalar (ucuzdan bahalıya):</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {SHOP_CATALOG.map((p) => {
              const owned =
                (p.kind === 'pickaxe' && economy.pickaxeTier >= (p.tier ?? 0)) ||
                (p.kind === 'sword' && economy.swordTier >= (p.tier ?? 0)) ||
                (p.kind === 'armor' && economy.armorTier >= (p.tier ?? 0));
              const costGold = p.costGold ?? 0;
              const costDiamond = p.costDiamond ?? 0;
              const canAfford =
                (costGold > 0 ? (economy.bag.gold ?? 0) >= costGold : true) &&
                (costDiamond > 0 ? (economy.bag.diamond ?? 0) >= costDiamond : true) &&
                (costGold > 0 || costDiamond > 0 ? true : economy.coins >= p.price);
              const priceLabel = costGold > 0 ? `${costGold} Qızıl` : costDiamond > 0 ? `${costDiamond} Elmas` : `$${p.price}`;
              const Icon = p.kind === 'pickaxe' ? Pickaxe : p.kind === 'armor' ? Shield : ShoppingBag;

              return (
                <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-black/35 border border-white/10 p-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" style={{ color: p.color }} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate text-white">{p.name}</div>
                      <div className="text-[10px] text-white/60 truncate">{p.desc}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={owned || !canAfford}
                    onClick={() => onBuy(p)}
                    className={`shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-mono-hud font-bold ${
                      owned
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 cursor-default'
                        : canAfford
                          ? 'bg-yellow-400 hover:bg-yellow-300 text-slate-950 cursor-pointer'
                          : 'bg-white/10 text-white/35 cursor-not-allowed'
                    }`}
                  >
                    {owned ? 'Var' : priceLabel}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
