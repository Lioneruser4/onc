import { useMemo, useRef, useState } from 'react';
import { Check, Search, Shield, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import type { ClanRecord } from '../firebase/worldStore';
import { screenDeltaToGame } from '../game/screen';

export interface ClanRequestItem {
  playerId: string;
  playerName: string;
  clanId: string;
  clanName: string;
  ownerId: string;
}

export interface OnlinePlayerItem {
  socketId: string;
  playerId: string;
  name: string;
  clanName: string;
}

interface ClanModalProps {
  currentClanName: string;
  currentClanId: string;
  currentPlayerId: string;
  isAdmin: boolean;
  clans: ClanRecord[];
  requests: ClanRequestItem[];
  onlinePlayers: OnlinePlayerItem[];
  appliedClanIds: string[];
  onClose: () => void;
  onCreateClan: (name: string) => Promise<void>;
  onApplyClan: (clan: ClanRecord) => void;
  onLeaveClan: () => Promise<void>;
  onApproveRequest: (req: ClanRequestItem) => Promise<void>;
  onRejectRequest: (req: ClanRequestItem) => void;
  onInvitePlayer: (player: OnlinePlayerItem) => void;
  onDeleteClan: (clan: ClanRecord) => Promise<void>;
  onKickFromClan: (player: OnlinePlayerItem) => Promise<void>;
}

export function ClanModal({
  currentClanName,
  currentClanId,
  currentPlayerId,
  isAdmin,
  clans,
  requests,
  onlinePlayers,
  appliedClanIds,
  onClose,
  onCreateClan,
  onApplyClan,
  onLeaveClan,
  onApproveRequest,
  onRejectRequest,
  onInvitePlayer,
  onDeleteClan,
  onKickFromClan,
}: ClanModalProps) {
  const [nameInput, setNameInput] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ClanRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const touchRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const myClan = clans.find((c) => c.clanId === currentClanId);
  const isOwner = Boolean(myClan && myClan.ownerId === currentPlayerId);
  const canManage = isOwner || isAdmin;

  // Top 10 biggest clans, with search
  const visibleClans = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...clans]
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.ownerName.toLowerCase().includes(q))
      .sort((a, b) => b.memberCount - a.memberCount)
      .slice(0, 10);
  }, [clans, search]);

  const invitablePlayers = useMemo(
    () =>
      onlinePlayers.filter(
        (p) => p.playerId !== currentPlayerId && p.clanName !== currentClanName,
      ),
    [onlinePlayers, currentPlayerId, currentClanName],
  );

  const clanPlayersOnline = useMemo(
    () => onlinePlayers.filter((p) => p.clanName && p.playerId !== currentPlayerId),
    [onlinePlayers, currentPlayerId],
  );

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
        className="mc-panel modal-scroll w-full max-w-md rounded-xl p-5 space-y-4 text-white max-h-full overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          const touch = e.changedTouches[0];
          if (touch) touchRef.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
        }}
        onTouchMove={(e) => {
          const st = touchRef.current;
          if (!st) return;
          for (let i = 0; i < e.changedTouches.length; i++) {
            const touch = e.changedTouches[i];
            if (touch.identifier !== st.id) continue;
            const rawDx = touch.clientX - st.x;
            const rawDy = touch.clientY - st.y;
            st.x = touch.clientX;
            st.y = touch.clientY;
            const local = screenDeltaToGame(rawDx, rawDy);
            e.currentTarget.scrollTop -= local.y;
            break;
          }
        }}
        onTouchEnd={() => {
          touchRef.current = null;
        }}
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

        {confirmDelete && (
          <div className="rounded-lg border border-red-400/60 bg-red-950/60 p-3 space-y-2">
            <div className="text-xs text-red-100">
              «{confirmDelete.name}» klanını silmək istədiyinə əminsən? Bu əməliyyat geri qaytarılmır.
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = confirmDelete;
                  setConfirmDelete(null);
                  void onDeleteClan(target);
                }}
                className="flex-1 rounded-lg bg-red-600 hover:bg-red-500 py-1.5 text-xs font-bold text-white cursor-pointer"
              >
                Bəli, sil
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="flex-1 rounded-lg bg-white/10 hover:bg-white/20 py-1.5 text-xs font-semibold text-white/85 cursor-pointer"
              >
                Ləğv et
              </button>
            </div>
          </div>
        )}

        {currentClanName ? (
          <div className="rounded-lg bg-red-500/15 border border-red-400/40 p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] text-white/65">
                Sizin Klanınız {isAdmin ? '• Admin' : isOwner ? '• Sahib' : ''}
              </div>
              <div className="font-bold text-red-400 text-base truncate">{currentClanName}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isAdmin && myClan && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(myClan)}
                  className="rounded-lg bg-red-700 hover:bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                >
                  Klanı bağla
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void onLeaveClan()}
                className="mc-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-white/85 cursor-pointer"
              >
                Çıx
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-xs text-white/75 font-medium">
              Yeni Klan Yarat — <span className="text-yellow-300 font-semibold">350 qızıl</span>
            </label>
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
                Yarat ($350)
              </button>
            </div>
            {error && <p className="text-[11px] text-red-300">{error}</p>}
          </div>
        )}

        {/* Owner / Admin: pending join requests */}
        {canManage && requests.length > 0 && (
          <div className="space-y-1.5 rounded-lg bg-emerald-500/10 border border-emerald-400/30 p-2.5">
            <div className="text-xs font-semibold text-emerald-300">Qoşulma İstəkləri ({requests.length})</div>
            {requests.map((r) => (
              <div key={r.playerId} className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-1.5">
                <span className="text-xs font-semibold text-white truncate">
                  {r.playerName}
                  {isAdmin && r.clanName && <span className="text-red-400 font-normal ml-1">→ {r.clanName}</span>}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onApproveRequest(r)}
                    className="flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-500 px-2 py-1 text-[11px] font-bold text-white cursor-pointer"
                  >
                    <Check className="h-3 w-3" /> Qəbul et
                  </button>
                  <button
                    type="button"
                    onClick={() => onRejectRequest(r)}
                    className="rounded-md bg-white/10 hover:bg-white/20 px-2 py-1 text-[11px] font-semibold text-white/80 cursor-pointer"
                  >
                    Rədd et
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Owner / Admin: invite online players */}
        {canManage && (
          <div className="space-y-1.5 rounded-lg bg-sky-500/10 border border-sky-400/30 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
              <UserPlus className="h-3.5 w-3.5" /> Oyuncu Dəvət Et ({invitablePlayers.length})
            </div>
            {invitablePlayers.length === 0 ? (
              <p className="text-[11px] text-white/50">Dəvət etmək üçün onlayn oyunçu yoxdur.</p>
            ) : (
              <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                {invitablePlayers.map((p) => (
                  <div key={p.socketId} className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-1.5">
                    <span className="text-xs text-white truncate">
                      {p.clanName && <span className="text-red-400 mr-1">{p.clanName}</span>}
                      {p.name}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onInvitePlayer(p)}
                        className="rounded-md bg-sky-600 hover:bg-sky-500 px-2 py-1 text-[11px] font-bold text-white cursor-pointer"
                      >
                        Dəvət
                      </button>
                      {isAdmin && p.clanName && (
                        <button
                          type="button"
                          onClick={() => void onKickFromClan(p)}
                          className="flex items-center gap-1 rounded-md bg-red-700 hover:bg-red-600 px-2 py-1 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <UserMinus className="h-3 w-3" /> Klandan at
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Admin: kick online players from their clans */}
        {isAdmin && clanPlayersOnline.length > 0 && (
          <div className="space-y-1.5 rounded-lg bg-amber-500/10 border border-amber-400/30 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <UserMinus className="h-3.5 w-3.5" /> Admin — Klandan at ({clanPlayersOnline.length})
            </div>
            <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
              {clanPlayersOnline.map((p) => (
                <div key={`kick-${p.socketId}`} className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-1.5">
                  <span className="text-xs text-white truncate">
                    <span className="text-red-400 mr-1">{p.clanName}</span>
                    {p.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => void onKickFromClan(p)}
                    className="flex items-center gap-1 rounded-md bg-red-700 hover:bg-red-600 px-2 py-1 text-[11px] font-bold text-white cursor-pointer shrink-0"
                  >
                    <UserMinus className="h-3 w-3" /> At
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white/75">
            <Users className="h-3.5 w-3.5" /> Ən Böyük 10 Klan
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Klan axtar..."
              className="w-full rounded-lg bg-black/40 border border-white/20 pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-red-400"
            />
          </div>
          <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
            {visibleClans.length === 0 ? (
              <p className="text-xs text-white/50 py-3 text-center">
                {search.trim() ? 'Klan tapılmadı.' : 'Hələ klan yoxdur. İlk klanı sən yarat.'}
              </p>
            ) : (
              visibleClans.map((c, idx) => {
                const isMine = c.clanId === currentClanId;
                const applied = appliedClanIds.includes(c.clanId);
                return (
                  <div
                    key={c.clanId}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/5 border border-white/10 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-red-400 truncate">
                        <span className="text-white/40 font-mono-hud text-xs mr-1">#{idx + 1}</span>
                        {c.name}
                      </div>
                      <div className="text-[11px] text-white/55">
                        Sahibi: {c.ownerName} • {c.memberCount} üzv
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isMine && !currentClanId ? (
                        c.ownerId === currentPlayerId ? (
                          <button
                            type="button"
                            onClick={() => onApplyClan(c)}
                            className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white shrink-0 cursor-pointer"
                          >
                            Klana gir
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={applied}
                            onClick={() => onApplyClan(c)}
                            className={`mc-btn rounded-lg px-3 py-1.5 text-xs font-semibold text-white shrink-0 ${
                              applied ? 'opacity-60 cursor-default' : 'cursor-pointer'
                            }`}
                          >
                            {applied ? 'İstək göndərildi' : 'İstək at'}
                          </button>
                        )
                      ) : isMine ? (
                        <span className="text-[11px] font-semibold text-emerald-300 shrink-0">Sizin klan</span>
                      ) : null}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(c)}
                          title="Klanı bağla"
                          className="flex h-7 w-7 items-center justify-center rounded-md bg-red-700 hover:bg-red-600 text-white cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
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
