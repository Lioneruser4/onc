import { useState } from 'react';
import { Shield, Users, X } from 'lucide-react';
import type { ClanRecord } from '../firebase/worldStore';

interface ClanModalProps {
  currentClanName: string;
  currentClanId: string;
  clans: ClanRecord[];
  onClose: () => void;
  onCreateClan: (name: string) => Promise<void>;
  onJoinClan: (clan: ClanRecord) => Promise<void>;
  onLeaveClan: () => Promise<void>;
}

export function ClanModal({
  currentClanName,
  currentClanId,
  clans,
  onClose,
  onCreateClan,
  onJoinClan,
  onLeaveClan,
}: ClanModalProps) {
  const [nameInput, setNameInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    const clean = nameInput.trim();
    if (clean.length < 2) {
      setError('Klan adı ən az 2 hərf olmalıdır.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreateClan(clean);
      setNameInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Klan yaradıla bilmədi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="mc-panel w-full max-w-md rounded-xl p-5 space-y-4 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/15 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-red-400" />
            <h2 className="font-pixel text-sm text-red-400">KLANLAR</h2>
          </div>
          <button type="button" onClick={onClose} className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {currentClanName ? (
          <div className="rounded-lg bg-red-500/15 border border-red-400/40 p-3 flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] text-white/65">Sizin Klanınız (qalıcı)</div>
              <div className="font-bold text-red-400 text-base">[{currentClanName.toUpperCase()}]</div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onLeaveClan()}
              className="mc-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-white/85 cursor-pointer"
            >
              Çıx
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-xs text-white/75 font-medium">Yeni Klan Yarat (heç vaxt silinmir)</label>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={20}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Məs: QARTAL"
                className="flex-1 rounded-lg bg-black/40 border border-white/20 px-3 py-2 text-sm text-white outline-none focus:border-red-400"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreate()}
                className="rounded-lg bg-red-600 hover:bg-red-500 px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                Yarat
              </button>
            </div>
            {error && <p className="text-[11px] text-red-300">{error}</p>}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white/75">
            <Users className="h-3.5 w-3.5" /> Mövcud Klanlar ({clans.length})
          </div>
          <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
            {clans.length === 0 ? (
              <p className="text-xs text-white/50 py-3 text-center">Hələ klan yoxdur. İlk klanı sən yarat.</p>
            ) : (
              clans.map((c) => {
                const isMine = c.clanId === currentClanId;
                return (
                  <div
                    key={c.clanId}
                    className="flex items-center justify-between rounded-lg bg-white/5 border border-white/10 px-3 py-2"
                  >
                    <div>
                      <div className="text-sm font-bold text-red-400">[{c.name.toUpperCase()}]</div>
                      <div className="text-[11px] text-white/55">
                        Sahibi: {c.ownerName} • {c.memberCount} üzv
                      </div>
                    </div>
                    {!isMine ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onJoinClan(c)}
                        className="mc-btn rounded-lg px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        Qoşul
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-emerald-300">Sizin klan</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
