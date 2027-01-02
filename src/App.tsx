import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  AlertTriangle,
  BedDouble,
  Coins,
  Compass,
  Crown,
  Feather,
  Globe,
  Grid2x2,
  Heart,
  Home,
  Maximize2,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  Move,
  Package,
  Palette,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Type,
  User as UserIcon,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { testConnection } from './firebase/config';
import { applyScreenRotation, screenDeltaToGame } from './game/screen';
import { useRotationScroll } from './game/scroll';
import { installTouchGuards } from './game/touchGuard';
import {
  clearPlayerClan,
  createPermanentClan,
  deleteClanById,
  loadAllClans,
  loadAllPlayerBeds,
  loadAllWorldObjects,
  loadLocalDeltas,
  loadLocalProfile,
  loadPlayerProfile,
  loadSharedChunks,
  loadUnseenRaids,
  markRaidsSeen,
  recordRaidAlert,
  saveLocalDeltas,
  savePlayerProfile,
  saveSharedDirtyChunks,
  saveWorldObject,
  updateClanMemberCount,
  type ClanRecord,
  type PlayerProfile,
  type RaidAlertRecord,
} from './firebase/worldStore';
import {
  ensureFullscreen,
  getPlayerIdentity,
  initTelegramFullscreen,
  isOwnerPlayer,
  isTouchDevice,
  requestBrowserFullscreen,
  saveLocalPlayerName,
  saveManualTelegramId,
  syncTelegramSafeArea,
  tryLockLandscape,
} from './game/telegram';
import {
  createEmptyChest,
  depositIntoChest,
  ITEMS,
  loadEconomy,
  loadLocalChests,
  loadLocalFlags,
  loadLocalSigns,
  parseEconomy,
  pickaxeName,
  saveEconomy,
  saveLocalChests,
  saveLocalFlags,
  saveLocalSigns,
  serializeEconomy,
  swordDamageForTier,
  swordName,
  type ChestSlots,
  type FlagRecord,
  type ItemId,
  type PlayerEconomy,
  type ShopProduct,
  type SignRecord,
} from './game/economy';
import { sfx } from './game/sound';
import { DEFAULT_HUD_PREFS, loadHudPrefs, saveHudPrefs, type HudPreferences } from './game/hudPrefs';
import { detectInitialLang, getT, LANG_LABELS, saveLang, type LangCode } from './game/i18n';
import { ProximityVoiceManager, type RemoteSpeakerInfo } from './game/voice';
import { getAtlasBundle } from './voxel/atlas';
import { BLOCK_ID, BLOCKS, DEFAULT_HOTBAR, HOTBAR_SLOTS, PLACEABLE_BLOCKS, type BlockCategory, type BlockId } from './voxel/blocks';
import { VoxelEngine, type EngineStats, type RemotePlayerPayload } from './voxel/VoxelEngine';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TouchPad } from './components/TouchPad';
import { ClanModal, type ClanRequestItem, type OnlinePlayerItem } from './components/ClanModal';
import { ChatDrawer, type ChatMsgItem } from './components/ChatDrawer';
import { OutfitModal } from './components/OutfitModal';
import { ChestModal } from './components/ChestModal';
import { MarketModal } from './components/MarketModal';
import { SignModal } from './components/SignModal';
import { InventoryModal } from './components/InventoryModal';
import {
  getDefaultAvatarColors,
  parseAvatarColors,
  serializeAvatarColors,
  type AvatarColors,
} from './voxel/avatar';

type CatalogTab = 'all' | BlockCategory;

function formatBanTime(ms: number): string {
  const totalMin = Math.max(0, Math.ceil(ms / 60_000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days} gün ${hours} saat`;
  if (hours > 0) return `${hours} saat ${mins} dəq`;
  return `${mins} dəq`;
}

const DEFAULT_RENDER_URL = 'https://onc-h4wi.onrender.com';
const KEEP_ALIVE_URL = `${DEFAULT_RENDER_URL}/api/health`;
const LANG_OPTIONS: LangCode[] = ['az', 'tr', 'ru', 'en'];
const HOTBAR_KEY = 'craftworld_hotbar_v1';
const CLAN_CREATE_COST = 350;
const RIPE_CROP_ITEMS: Record<number, ItemId> = {
  [BLOCK_ID.WHEAT_2]: 'wheat',
  [BLOCK_ID.CARROT_2]: 'carrot',
  [BLOCK_ID.POTATO_2]: 'potato',
};

interface ClanInviteItem {
  playerId: string;
  clanId: string;
  clanName: string;
  ownerId: string;
  ownerName: string;
}

function loadHotbar(): BlockId[] {
  try {
    const raw = window.localStorage.getItem(HOTBAR_KEY);
    if (raw) {
      const arr: unknown = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length === HOTBAR_SLOTS && arr.every((n) => typeof n === 'number' && BLOCKS[n])) {
        return arr as BlockId[];
      }
    }
  } catch {
    // Fallback to defaults
  }
  return [...DEFAULT_HOTBAR];
}

function saveHotbar(list: BlockId[]): void {
  try {
    window.localStorage.setItem(HOTBAR_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

const INITIAL_STATS: EngineStats = {
  fps: 60,
  visibleChunks: 0,
  totalChunks: 0,
  px: 0,
  py: 23,
  pz: 6,
  thirdPerson: false,
  pointerLocked: false,
  blockCount: 0,
  lookingAtBed: null,
  lookingAtChest: null,
  lookingAtSign: null,
  nearestFriend: null,
};

function VoxelGame() {
  const identity = useMemo(() => getPlayerIdentity(), []);
  const atlas = useMemo(() => getAtlasBundle(), []);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<VoxelEngine | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const voiceRef = useRef<ProximityVoiceManager | null>(null);
  const dirtyQueueRef = useRef<Set<string>>(new Set());
  const saveTimerRef = useRef<number | null>(null);
  const bedTimerRef = useRef<number | null>(null);
  const bedOwnersRef = useRef<PlayerProfile[]>([]);
  const remotePosRef = useRef<Map<string, RemoteSpeakerInfo>>(new Map());
  const lastRaidPingRef = useRef<number>(0);
  const hurtTimerRef = useRef<number | null>(null);
  const fruitTimersRef = useRef<number[]>([]);
  const inLobbyRef = useRef(true);
  const deathPosRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const modalTouchRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const [lang, setLang] = useState<LangCode>(() => detectInitialLang());
  const t = useMemo(() => getT(lang), [lang]);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const [inLobby, setInLobby] = useState(true);
  useEffect(() => {
    inLobbyRef.current = inLobby;
  }, [inLobby]);
  const [hp, setHp] = useState(100);
  const hpRef = useRef(100);
  const [hurtFlash, setHurtFlash] = useState(false);

  const [playerName, setPlayerName] = useState(identity.name);
  const [clanId, setClanId] = useState('');
  const [clanName, setClanName] = useState('');
  const [homeBed, setHomeBed] = useState<{ hasBed: boolean; x: number; y: number; z: number }>({
    hasBed: false,
    x: 0,
    y: 23,
    z: 0,
  });
  const homeBedRef = useRef(homeBed);
  useEffect(() => {
    homeBedRef.current = homeBed;
  }, [homeBed]);

  const [avatarColors, setAvatarColors] = useState<AvatarColors>(() => getDefaultAvatarColors(identity.playerId));

  const profileRef = useRef({
    name: identity.name,
    clanId: '',
    clanName: '',
    skin: serializeAvatarColors(getDefaultAvatarColors(identity.playerId)),
  });
  useEffect(() => {
    const skinStr = serializeAvatarColors(avatarColors);
    profileRef.current = { name: playerName, clanId, clanName, skin: skinStr };
    engineRef.current?.updateLocalIdentity(playerName, clanName);
    engineRef.current?.setLocalAvatarColors(avatarColors);
  }, [playerName, clanId, clanName, avatarColors]);

  const isTouch = useMemo(() => isTouchDevice(), []);
  const [hotbar, setHotbar] = useState<BlockId[]>(() => loadHotbar());
  const [activeSlot, setActiveSlot] = useState(0);
  const [loadingWorld, setLoadingWorld] = useState(false);
  const [loadPct, setLoadPct] = useState(0);
  const loadingTimerRef = useRef<number | null>(null);
  const [clanRequests, setClanRequests] = useState<ClanRequestItem[]>([]);
  const [clanInvite, setClanInvite] = useState<ClanInviteItem | null>(null);
  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayerItem[]>([]);
  const [appliedClanIds, setAppliedClanIds] = useState<string[]>([]);
  const [stats, setStats] = useState<EngineStats>(INITIAL_STATS);
  const [onlineCount, setOnlineCount] = useState(1);

  const cloudLoadedRef = useRef(false);
  const worldLoadReadyRef = useRef(false);
  const joinRequestedRef = useRef(false);
  const hasJoinedWorldRef = useRef(false);
  const worldSnapshotReceivedRef = useRef(false);
  const joinServerRef = useRef<(() => void) | null>(null);
  const [economy, setEconomy] = useState<PlayerEconomy>(() => loadEconomy());
  const economyRef = useRef(economy);
  useEffect(() => {
    economyRef.current = economy;
    engineRef.current?.setToolTiers(economy.pickaxeTier, economy.swordTier);
    if (cloudLoadedRef.current) {
      const bed = homeBedRef.current;
      const prof = profileRef.current;
      void savePlayerProfile({
        playerId: identity.playerId,
        name: prof.name,
        clanId: prof.clanId,
        clanName: prof.clanName,
        skin: prof.skin,
        economyJson: serializeEconomy(economy),
        hasBed: bed.hasBed,
        bedX: bed.x,
        bedY: bed.y,
        bedZ: bed.z,
      }).catch(() => {});
    }
  }, [economy, identity.playerId]);

  const [chests, setChests] = useState<Record<string, ChestSlots>>(() => loadLocalChests());
  const chestsRef = useRef(chests);
  useEffect(() => {
    chestsRef.current = chests;
  }, [chests]);

  const [signs, setSigns] = useState<Record<string, SignRecord>>(() => loadLocalSigns());
  const signsRef = useRef(signs);
  useEffect(() => {
    signsRef.current = signs;
  }, [signs]);

  const [flags, setFlags] = useState<Record<string, FlagRecord>>(() => loadLocalFlags());

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [clanOpen, setClanOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [outfitOpen, setOutfitOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [tgIdDraft, setTgIdDraft] = useState('');
  const [activeChestKey, setActiveChestKey] = useState<string | null>(null);
  const [activeSignCoords, setActiveSignCoords] = useState<{ wx: number; wy: number; wz: number } | null>(null);
  const [editingHud, setEditingHud] = useState(false);

  const isOwner = useMemo(() => isOwnerPlayer(identity.playerId), [identity.playerId]);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [ownerBans, setOwnerBans] = useState<Array<{ playerId: string; name: string; until: number }>>([]);
  const [ownerClanConfirmId, setOwnerClanConfirmId] = useState<string | null>(null);
  const [banInfo, setBanInfo] = useState<{ until: number; reason: string } | null>(null);
  const [banNow, setBanNow] = useState(Date.now());
  const catalogScroll = useRotationScroll();
  const ownerScroll = useRotationScroll();

  // Load clans and ban list when the admin panel opens; tick the ban countdown
  useEffect(() => {
    if (!ownerOpen) return;
    setOwnerClanConfirmId(null);
    void loadAllClans().then(setClans).catch(() => {});
    socketRef.current?.emit('owner:bans_get');
  }, [ownerOpen]);

  useEffect(() => {
    if (!banInfo) return;
    setBanNow(Date.now());
    const id = window.setInterval(() => setBanNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [banInfo]);

  useEffect(() => {
    if (banInfo && banNow >= banInfo.until) setBanInfo(null);
  }, [banInfo, banNow]);
  const [ownerGod, setOwnerGod] = useState(true);
  const ownerGodRef = useRef(true);
  useEffect(() => {
    ownerGodRef.current = ownerGod;
  }, [ownerGod]);
  const [ownerOneHit, setOwnerOneHit] = useState(true);
  const [ownerFly, setOwnerFly] = useState(false);

  const [clans, setClans] = useState<ClanRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMsgItem[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [raidAlerts, setRaidAlerts] = useState<RaidAlertRecord[]>([]);
  const [micOn, setMicOn] = useState(false);
  const [hudPrefs, setHudPrefs] = useState<HudPreferences>(() => loadHudPrefs());

  const [bedSavingPct, setBedSavingPct] = useState<number | null>(null);
  const [bedReturnPct, setBedReturnPct] = useState<number | null>(null);
  const bedReturnTimerRef = useRef<number | null>(null);
  const bedReturnActiveRef = useRef(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTick, setToastTick] = useState(0);
  const [nameDraft, setNameDraft] = useState(identity.name);

  const activeBlockId = hotbar[activeSlot];
  const activeBlock = BLOCKS[activeBlockId];

  // Remember the 5 personalized hotbar slots
  useEffect(() => {
    saveHotbar(hotbar);
  }, [hotbar]);

  const chatOpenRef = useRef(false);
  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setUnreadChat(0);
  }, [chatOpen]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setToastTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 1900);
    return () => window.clearTimeout(timer);
  }, [toast, toastTick]);

  // Auto fullscreen everywhere: Telegram Mini App + normal browsers (retry on first touch/click)
  useEffect(() => {
    const syncViewport = () => {
      applyScreenRotation();
      syncTelegramSafeArea();
    };
    initTelegramFullscreen(syncViewport);
    const uninstallTouchGuards = installTouchGuards();
    applyScreenRotation();
    let lastGestureAt = 0;
    const onGesture = () => {
      void voiceRef.current?.resumeAudio();
      const now = Date.now();
      if (now - lastGestureAt < 1200) return;
      lastGestureAt = now;
      const tg = window.Telegram?.WebApp;
      const needFullscreen = tg ? !tg.isFullscreen : !document.fullscreenElement;
      if (needFullscreen) ensureFullscreen();
      else tryLockLandscape();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        initTelegramFullscreen(syncViewport);
        syncViewport();
      }
    };
    const onResize = () => {
      applyScreenRotation();
      syncTelegramSafeArea();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('touchend', onGesture, { passive: true });
    window.addEventListener('click', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture);
    document.addEventListener('fullscreenchange', onResize);
    const lateTgTimer = window.setTimeout(() => initTelegramFullscreen(syncViewport), 700);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.addEventListener('screenrotationchange', onResize);
    return () => {
      uninstallTouchGuards();
      window.clearTimeout(lateTgTimer);
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('touchend', onGesture);
      window.removeEventListener('click', onGesture);
      window.removeEventListener('keydown', onGesture);
      document.removeEventListener('fullscreenchange', onResize);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.removeEventListener('screenrotationchange', onResize);
    };
  }, []);

  // Keep Render server awake forever: ping every 50 seconds
  useEffect(() => {
    const ping = () => {
      void fetch(KEEP_ALIVE_URL, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
    };
    ping();
    const id = window.setInterval(ping, 50_000);
    return () => window.clearInterval(id);
  }, []);

  const handleChangeLang = useCallback((next: LangCode) => {
    setLang(next);
    saveLang(next);
  }, []);

  const updatePrefs = useCallback((patch: Partial<HudPreferences>) => {
    setHudPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveHudPrefs(next);
      if (patch.sensitivity !== undefined) {
        engineRef.current?.setLookSensitivity(patch.sensitivity);
      }
      return next;
    });
  }, []);

  // Fast instant save (local backup immediately + Firebase Firestore in ~400ms!)
  const flushSave = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const keys = Array.from(dirtyQueueRef.current);
    if (keys.length === 0) return;
    dirtyQueueRef.current.clear();

    saveLocalDeltas(engine.exportChunkDeltas(), identity.playerId);
    try {
      const chunkMap = new Map<string, Map<number, number>>();
      for (const k of keys) chunkMap.set(k, engine.getChunkDeltaMap(k));
      await saveSharedDirtyChunks(identity.playerId, chunkMap);
    } catch (err) {
      keys.forEach((key) => dirtyQueueRef.current.add(key));
      console.error('Cloud world save failed; changes are queued for retry.', err);
      if (saveTimerRef.current === null) {
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null;
          void flushSave();
        }, 5000);
      }
    }
  }, [identity.playerId]);

  const scheduleFastSave = useCallback(
    (dirtyChunkKeys: string[]) => {
      const engine = engineRef.current;
      if (engine) saveLocalDeltas(engine.exportChunkDeltas(), identity.playerId);
      for (const k of dirtyChunkKeys) dirtyQueueRef.current.add(k);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      // Flush immediately to the cloud on every change
      void flushSave();
    },
    [flushSave],
  );

  // Detect if player damaged another player's bed or house (within 7 blocks of their saved bed)
  const checkRaidAttribution = useCallback(
    (wx: number, wy: number, wz: number, prevId: number) => {
      const owners = bedOwnersRef.current;
      if (owners.length === 0) return;
      const now = Date.now();
      const me = profileRef.current;

      for (const owner of owners) {
        if (!owner.hasBed || owner.playerId === identity.playerId) continue;
        // Skip teammates in same clan
        if (me.clanId && owner.clanId && me.clanId === owner.clanId) continue;

        const isExactBed =
          prevId === BLOCK_ID.BED &&
          Math.abs(wx - owner.bedX) <= 1 &&
          Math.abs(wy - owner.bedY) <= 1 &&
          Math.abs(wz - owner.bedZ) <= 1;

        const distToHome = Math.hypot(wx - owner.bedX, wy - owner.bedY, wz - owner.bedZ);
        if (isExactBed) {
          socketRef.current?.emit('raid:event', { victimId: owner.playerId, kind: 'bed_destroyed' });
          void recordRaidAlert(owner.playerId, identity.playerId, me.name, me.clanName, 'bed_destroyed').catch(() => {});
          showToast(`${owner.name} adlı oyunçunun yatağını qırdın!`);
          break;
        } else if (distToHome <= 7.5 && now - lastRaidPingRef.current > 2500) {
          lastRaidPingRef.current = now;
          socketRef.current?.emit('raid:event', { victimId: owner.playerId, kind: 'house_damaged' });
          void recordRaidAlert(owner.playerId, identity.playerId, me.name, me.clanName, 'house_damaged').catch(() => {});
          break;
        }
      }
    },
    [identity.playerId, showToast],
  );

  // Initialize Three.js Voxel Engine, Socket.io Multiplayer, Voice, and Firebase World Load
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const voice = new ProximityVoiceManager();
    voiceRef.current = voice;

    const engine = new VoxelEngine(
      container,
      {
        onStats: (next) => setStats(next),
        onBlockChanged: (wx, wy, wz, prevId, nextId, dirtyKeys) => {
          if (prevId === BLOCK_ID.FRUIT && nextId === BLOCK_ID.AIR) {
            // Fruit restores +20 HP (capped at 100) and respawns in 5-10 minutes
            const current = hpRef.current;
            const nextHp = Math.min(100, current + 20);
            hpRef.current = nextHp;
            setHp(nextHp);
            socketRef.current?.emit('player:heal', { amount: 20 });
            socketRef.current?.emit('fruit:picked', { wx, wy, wz });
            socketRef.current?.emit('block:set', { wx, wy, wz, blockId: BLOCK_ID.AIR });
            showToast(current >= 100 ? tRef.current.hpFull : `${tRef.current.fruitHealed} (${nextHp}/100)`);

            // Offline / local fallback respawn after 5-10 minutes
            const respawnMs = 300_000 + Math.floor(Math.random() * 300_000);
            const timerId = window.setTimeout(() => {
              engineRef.current?.setRemoteBlock(wx, wy, wz, BLOCK_ID.FRUIT);
            }, respawnMs);
            fruitTimersRef.current.push(timerId);
            return;
          }

          // Harvest ripe crops instantly into the bag (saved to storage right away)
          const harvestItem = RIPE_CROP_ITEMS[prevId];
          if (harvestItem && nextId === BLOCK_ID.AIR) {
            const yieldQty = 1 + Math.floor(Math.random() * 3);
            setEconomy((prev) => {
              const next: PlayerEconomy = {
                ...prev,
                bag: { ...prev.bag, [harvestItem]: (prev.bag[harvestItem] ?? 0) + yieldQty },
              };
              saveEconomy(next);
              return next;
            });
            sfx.playCoin();
            showToast(`+${yieldQty} ${ITEMS[harvestItem].name} yığıldı!`);
          }

          scheduleFastSave(dirtyKeys);
          socketRef.current?.emit('block:set', { wx, wy, wz, blockId: nextId });
          if (nextId === BLOCK_ID.SIGN) {
            setActiveSignCoords({ wx, wy, wz });
          } else if (nextId === BLOCK_ID.CLAN_FLAG) {
            const key = `${wx},${wy},${wz}`;
            const rec: FlagRecord = {
              key,
              wx,
              wy,
              wz,
              clanName: profileRef.current.clanName || 'KLAN',
              color: '#dc2626',
              ownerId: identity.playerId,
              ownerName: profileRef.current.name,
            };
            setFlags((prev) => {
              const next = { ...prev, [key]: rec };
              saveLocalFlags(next);
              return next;
            });
            engineRef.current?.upsertFlagSprite(rec);
            socketRef.current?.emit('flag:set', rec);
            void saveWorldObject('flag', key, rec, identity.playerId).catch((err) => {
              console.error('Cloud flag save failed.', err);
            });
            showToast(`🚩 ${rec.clanName} bayrağı qoyuldu`);
          }
          // Paid blocks: chests, steel doors and hard stone come from the market bag
          const paidItem: Partial<Record<number, ItemId>> = {
            [BLOCK_ID.CHEST]: 'chest',
            [BLOCK_ID.BIG_CHEST]: 'big_chest',
            [BLOCK_ID.LOCKED_DOOR]: 'locked_door',
            [BLOCK_ID.HARD_STONE]: 'hard_stone',
          };
          const paidItemId = paidItem[nextId];
          if (paidItemId) {
            setEconomy((prev) => {
              const next: PlayerEconomy = {
                ...prev,
                bag: { ...prev.bag, [paidItemId]: Math.max(0, (prev.bag[paidItemId] ?? 0) - 1) },
              };
              saveEconomy(next);
              return next;
            });
          }
          // Chest broken: its items fly out and gather on the ground
          if ((prevId === BLOCK_ID.CHEST || prevId === BLOCK_ID.BIG_CHEST) && nextId === BLOCK_ID.AIR) {
            const key = `${wx},${wy},${wz}`;
            const slots = chestsRef.current[key];
            if (slots) {
              const drops: Array<{ itemId: string; qty: number }> = [];
              for (const s of slots) {
                if (s && s.qty > 0) drops.push({ itemId: s.itemId, qty: s.qty });
              }
              if (drops.length > 0) engineRef.current?.dropPickups(wx, wy, wz, drops);
              setChests((prev) => {
                if (!(key in prev)) return prev;
                const next = { ...prev };
                delete next[key];
                saveLocalChests(next);
                return next;
              });
            }
          }
          // Clan flag removed: clear the board, local cache and server record
          if (prevId === BLOCK_ID.CLAN_FLAG && nextId === BLOCK_ID.AIR) {
            const key = `${wx},${wy},${wz}`;
            setFlags((prev) => {
              if (!(key in prev)) return prev;
              const next = { ...prev };
              delete next[key];
              saveLocalFlags(next);
              return next;
            });
            engineRef.current?.removeFlagSprite(key);
            socketRef.current?.emit('flag:remove', { key });
          }
          if (nextId === BLOCK_ID.AIR && prevId !== BLOCK_ID.AIR) {
            checkRaidAttribution(wx, wy, wz, prevId);
          }
        },
        onPickBlock: (blockId) => {
          setHotbar((prev) => {
            const idx = prev.indexOf(blockId);
            if (idx >= 0) {
              setActiveSlot(idx);
              return prev;
            }
            const copy = [...prev];
            copy[activeSlot] = blockId;
            return copy;
          });
          const def = BLOCKS[blockId];
          if (def) showToast(def.name);
        },
        onPointerLockChange: (locked) => setStats((s) => ({ ...s, pointerLocked: locked })),
        onPlayerMove: (x, y, z, yaw, pitch, moving) => {
          // Not joined / dead in lobby: keep the player invisible to others until Join is pressed
          if (!hasJoinedWorldRef.current || inLobbyRef.current || hpRef.current <= 0) return;
          socketRef.current?.emit('player:move', {
            x,
            y,
            z,
            yaw,
            pitch,
            moving,
            speaking: voice.isEnabled() && !voice.isMuted(),
          });
        },
        onSwing: () => {
          socketRef.current?.emit('player:swing');
        },
        onAttackPlayer: (targetSocketId) => {
          const damage = swordDamageForTier(economyRef.current.swordTier);
          socketRef.current?.emit('player:attack', { targetSocketId, damage });
        },
        onOpenChest: (wx, wy, wz) => {
          setActiveChestKey(`${wx},${wy},${wz}`);
        },
        onEditSign: (wx, wy, wz) => {
          setActiveSignCoords({ wx, wy, wz });
        },
        onOreMined: (wx, wy, wz, ore) => {
          // Ore items fall to the ground now; picking them up adds them to the bag
          socketRef.current?.emit('ore:mined', { wx, wy, wz, ore });
        },
        onPickupItem: (itemId, qty) => {
          const id = itemId as ItemId;
          const meta = ITEMS[id];
          if (!meta || qty <= 0) return;
          setEconomy((prev) => {
            const next: PlayerEconomy = {
              ...prev,
              bag: { ...prev.bag, [id]: (prev.bag[id] ?? 0) + qty },
            };
            saveEconomy(next);
            return next;
          });
          sfx.playCoin();
          showToast(`+${qty} ${meta.name}`);
        },
        onMineDenied: (msg) => {
          showToast(msg);
        },
        canPlaceBlock: (blockId) => {
          const bag = economyRef.current.bag;
          if (blockId === BLOCK_ID.CHEST) return (bag.chest ?? 0) > 0;
          if (blockId === BLOCK_ID.BIG_CHEST) return (bag.big_chest ?? 0) > 0;
          if (blockId === BLOCK_ID.LOCKED_DOOR) return (bag.locked_door ?? 0) > 0;
          if (blockId === BLOCK_ID.HARD_STONE) return (bag.hard_stone ?? 0) > 0;
          return true;
        },
      },
      { playerId: identity.playerId, name: identity.name, clanName: '' },
    );
    engine.setLookSensitivity(hudPrefs.sensitivity);
    engine.setToolTiers(economyRef.current.pickaxeTier, economyRef.current.swordTier);
    if (isOwner) {
      engine.setOwnerMode(true);
      engine.setOwnerOneHit(true);
      setEconomy((prev) => {
        const next: PlayerEconomy = {
          ...prev,
          coins: Math.max(prev.coins, 999999),
          pickaxeTier: 3,
          swordTier: 3,
          armorTier: 3,
        };
        saveEconomy(next);
        return next;
      });
    }
    // Render cached local signs & flags right away
    for (const s of Object.values(signsRef.current)) engine.upsertSignSprite(s);
    for (const f of Object.values(flags)) engine.upsertFlagSprite(f);
    engineRef.current = engine;

    // 1. Instant local backup load
    const localDeltas = loadLocalDeltas(identity.playerId);
    if (Object.keys(localDeltas).length > 0) engine.loadDeltas(localDeltas);
    const localProf = loadLocalProfile(identity.playerId);
    if (localProf?.clanId) setClanId(localProf.clanId);
    if (localProf?.clanName) setClanName(localProf.clanName);
    if (localProf?.skin) {
      const parsed = parseAvatarColors(localProf.skin, identity.playerId);
      setAvatarColors(parsed);
      engine.setLocalAvatarColors(parsed);
    }
    if (localProf?.hasBed && typeof localProf.bedX === 'number' && typeof localProf.bedY === 'number' && typeof localProf.bedZ === 'number') {
      setHomeBed({ hasBed: true, x: localProf.bedX, y: localProf.bedY, z: localProf.bedZ });
      engine.spawnSafelyNear(localProf.bedX, localProf.bedY, localProf.bedZ);
    }

    // 2. Connect ALL devices (GitHub Pages, Telegram, AI Studio, PC) to the same live Render server
    const envServer = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim().replace(/\/+$/, '');
    const primaryUrl = envServer || DEFAULT_RENDER_URL;
    const socket = io(primaryUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 3000,
      timeout: 15000,
    });
    let failCount = 0;
    socket.on('connect_error', () => {
      failCount++;
      if (failCount === 3) {
        showToast('Sunucuya bağlanıla bilmədi — bir az gözləyin...');
      }
    });
    socket.on('auth:error', (message: string) => {
      joinRequestedRef.current = false;
      hasJoinedWorldRef.current = false;
      setLoadingWorld(false);
      showToast(message || 'Telegram hesabı doğrulanmadı.');
    });
    socketRef.current = socket;
    voice.attachSocket(socket);

    // Apply a new clan membership locally (used after owner accepts or invite accepted)
    const applyClanLocal = (newClanId: string, newClanName: string) => {
      setClanId(newClanId);
      setClanName(newClanName);
      setAppliedClanIds([]);
      setClanInvite(null);
      setClanRequests((prev) => prev.filter((r) => r.clanId !== newClanId));
      setEconomy((prev) => {
        const next: PlayerEconomy = {
          ...prev,
          bag: { ...prev.bag, clan_flag: (prev.bag.clan_flag ?? 0) + 1 },
        };
        saveEconomy(next);
        return next;
      });
      setHotbar((prev) => {
        if (prev.includes(BLOCK_ID.CLAN_FLAG)) return prev;
        const copy = [...prev];
        copy[copy.length - 1] = BLOCK_ID.CLAN_FLAG;
        return copy;
      });
      const bed = homeBedRef.current;
      void savePlayerProfile({
        playerId: identity.playerId,
        name: profileRef.current.name,
        clanId: newClanId,
        clanName: newClanName,
        skin: profileRef.current.skin,
        hasBed: bed.hasBed,
        bedX: bed.x,
        bedY: bed.y,
        bedZ: bed.z,
      });
      socket.emit('player:meta', { clanName: newClanName });
      void loadAllClans().then(setClans).catch(() => {});
      showToast(`🚩 ${newClanName} klanına qoşuldun! Bayraq verildi!`);
    };

    const joinServer = () => {
      if (!joinRequestedRef.current || hasJoinedWorldRef.current || !socket.connected) return;
      hasJoinedWorldRef.current = true;
      worldSnapshotReceivedRef.current = false;
      socket.emit('player:join', {
        playerId: identity.playerId,
        name: profileRef.current.name,
        clanName: profileRef.current.clanName,
        skin: profileRef.current.skin,
        initData: identity.initData,
        ...engine.getPlayerPosition(),
        hasBed: Boolean(homeBedRef.current.hasBed),
        bedX: homeBedRef.current.x,
        bedY: homeBedRef.current.y,
        bedZ: homeBedRef.current.z,
      });
      socket.emit('player:armor', { tier: economyRef.current.armorTier });
    };
    joinServerRef.current = joinServer;
    socket.on('connect', joinServer);
    socket.on('disconnect', () => {
      hasJoinedWorldRef.current = false;
      worldSnapshotReceivedRef.current = false;
    });

    socket.on(
      'world:snapshot',
      (data: {
        players: RemotePlayerPayload[];
        chat: ChatMsgItem[];
        blocks: Array<{ wx: number; wy: number; wz: number; blockId: number }>;
        signs?: SignRecord[];
        flags?: FlagRecord[];
        chests?: Array<{ key: string; slots: ChestSlots }>;
        onlineCount?: number;
        spawnXZ?: { x: number; z: number } | null;
        spawnAnchor?: { x: number; y: number; z: number; onMountain?: boolean } | null;
      }) => {
        worldSnapshotReceivedRef.current = true;
        setChatMessages(data.chat || []);
        for (const b of data.blocks || []) {
          engine.setRemoteBlock(b.wx, b.wy, b.wz, b.blockId);
        }
        if (data.signs && data.signs.length > 0) {
          setSigns((prev) => {
            const next = { ...prev };
            for (const s of data.signs || []) {
              next[s.key] = s;
              engine.upsertSignSprite(s);
            }
            saveLocalSigns(next);
            return next;
          });
        }
        if (data.flags && data.flags.length > 0) {
          setFlags((prev) => {
            const next = { ...prev };
            for (const f of data.flags || []) {
              // Skip ghost flags whose block no longer exists in the world
              if (engine.getBlockIdAt(f.wx, f.wy, f.wz) !== BLOCK_ID.CLAN_FLAG) continue;
              next[f.key] = f;
              engine.upsertFlagSprite(f);
            }
            saveLocalFlags(next);
            return next;
          });
        }
        if (data.chests && data.chests.length > 0) {
          setChests((prev) => {
            const next: Record<string, ChestSlots> = { ...prev };
            for (const c of data.chests || []) {
              if (c && typeof c.key === 'string' && Array.isArray(c.slots)) next[c.key] = c.slots;
            }
            saveLocalChests(next);
            return next;
          });
        }
        remotePosRef.current.clear();
        for (const p of data.players || []) {
          engine.upsertRemotePlayer(p);
          remotePosRef.current.set(p.socketId, { socketId: p.socketId, x: p.x, y: p.y + 1.5, z: p.z });
        }
        setOnlinePlayers(
          (data.players || []).map((p) => ({
            socketId: p.socketId,
            playerId: p.playerId,
            name: p.name,
            clanName: p.clanName || '',
          })),
        );
        setOnlineCount(data.onlineCount ?? 1 + (data.players?.length || 0));
        if (!localProf?.hasBed && !homeBedRef.current.hasBed) {
          const fallbackPlayer = (data.players || []).find((p) => p.playerId !== identity.playerId) ?? data.players?.[0];
          const anchor =
            data.spawnAnchor ??
            (fallbackPlayer
              ? {
                  x: fallbackPlayer.x,
                  y: fallbackPlayer.y,
                  z: fallbackPlayer.z,
                  onMountain: fallbackPlayer.y >= 34,
                }
              : null);
          if (anchor) {
            const placed = engine.spawnNearPlayer(anchor.x, anchor.y, anchor.z, anchor.onMountain);
            socket.emit('player:move', {
              x: placed.x,
              y: placed.y,
              z: placed.z,
              yaw: placed.yaw,
              pitch: placed.pitch,
              moving: false,
            });
          } else if (data.spawnXZ) {
            engine.spawnSafelyNear(data.spawnXZ.x, 45, data.spawnXZ.z);
          }
        }
      },
    );

    socket.on('player:joined', (p: RemotePlayerPayload) => {
      engine.upsertRemotePlayer(p);
      remotePosRef.current.set(p.socketId, { socketId: p.socketId, x: p.x, y: p.y + 1.5, z: p.z });
      setOnlinePlayers((prev) =>
        prev.some((x) => x.socketId === p.socketId)
          ? prev
          : [...prev, { socketId: p.socketId, playerId: p.playerId, name: p.name, clanName: p.clanName || '' }],
      );
      setOnlineCount((c) => c + 1);
      if (voice.isEnabled()) void voice.connectToPeer(p.socketId);
    });

    socket.on('player:updated', (p: RemotePlayerPayload) => {
      engine.upsertRemotePlayer(p);
      setOnlinePlayers((prev) =>
        prev.map((x) =>
          x.socketId === p.socketId ? { ...x, name: p.name, clanName: p.clanName || '' } : x,
        ),
      );
      if (p.hasBed) {
        const entry: PlayerProfile = {
          playerId: p.playerId,
          name: p.name,
          clanId: '',
          clanName: p.clanName,
          hasBed: true,
          bedX: p.bedX ?? 0,
          bedY: p.bedY ?? 7,
          bedZ: p.bedZ ?? 0,
        };
        const exists = bedOwnersRef.current.findIndex((o) => o.playerId === p.playerId);
        if (exists >= 0) {
          bedOwnersRef.current[exists] = { ...bedOwnersRef.current[exists], ...entry, clanId: bedOwnersRef.current[exists].clanId };
        } else {
          bedOwnersRef.current.push(entry);
        }
      }
    });

    socket.on(
      'player:moved',
      (m: RemotePlayerPayload & { speaking?: boolean }) => {
        // If the join packet was missed, create the avatar from the move packet itself
        if (!engine.hasRemotePlayer(m.socketId) && m.playerId) {
          engine.upsertRemotePlayer(m);
        }
        engine.moveRemotePlayer(m.socketId, m.x, m.y, m.z, m.yaw, m.pitch, m.moving, m.speaking);
        remotePosRef.current.set(m.socketId, { socketId: m.socketId, x: m.x, y: m.y + 1.5, z: m.z });
      },
    );

    // Periodic full sync from the server self-heals any missing avatar
    socket.on('player:sync', (data: { players?: RemotePlayerPayload[]; onlineCount?: number }) => {
      const list = data.players || [];
      const seen = new Set<string>();
      for (const p of list) {
        if (!p?.socketId) continue;
        seen.add(p.socketId);
        engine.upsertRemotePlayer(p);
        remotePosRef.current.set(p.socketId, { socketId: p.socketId, x: p.x, y: p.y + 1.5, z: p.z });
      }
      for (const id of engine.getRemotePlayerIds()) {
        if (!seen.has(id)) {
          engine.removeRemotePlayer(id);
          remotePosRef.current.delete(id);
        }
      }
      setOnlinePlayers(
        list.map((p) => ({ socketId: p.socketId, playerId: p.playerId, name: p.name, clanName: p.clanName || '' })),
      );
      setOnlineCount(data.onlineCount ?? list.length + 1);
    });

    socket.on('player:swung', (data: { socketId: string }) => {
      engine.swingRemotePlayer(data.socketId);
    });

    socket.on('player:left', (data: { socketId: string }) => {
      engine.removeRemotePlayer(data.socketId);
      remotePosRef.current.delete(data.socketId);
      setOnlinePlayers((prev) => prev.filter((x) => x.socketId !== data.socketId));
      voice.removePeer(data.socketId);
      setOnlineCount((c) => Math.max(1, c - 1));
    });

    socket.on('block:changed', (b: { wx: number; wy: number; wz: number; blockId: number }) => {
      engine.setRemoteBlock(b.wx, b.wy, b.wz, b.blockId);
      if (b.blockId === BLOCK_ID.AIR) {
        const key = `${b.wx},${b.wy},${b.wz}`;
        engine.removeSignSprite(key);
        engine.removeFlagSprite(key);
        setFlags((prev) => {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          saveLocalFlags(next);
          return next;
        });
      }
    });

    socket.on('flag:removed', (d: { key?: string }) => {
      if (!d?.key) return;
      engine.removeFlagSprite(d.key);
      setFlags((prev) => {
        if (!(d.key! in prev)) return prev;
        const next = { ...prev };
        delete next[d.key!];
        saveLocalFlags(next);
        return next;
      });
    });

    socket.on('sign:updated', (s: SignRecord) => {
      if (!s?.key) return;
      setSigns((prev) => {
        const next = { ...prev, [s.key]: s };
        saveLocalSigns(next);
        return next;
      });
      engine.upsertSignSprite(s);
    });

    socket.on('flag:updated', (f: FlagRecord) => {
      if (!f?.key) return;
      setFlags((prev) => {
        const next = { ...prev, [f.key]: f };
        saveLocalFlags(next);
        return next;
      });
      engine.upsertFlagSprite(f);
    });

    // Shared chest live sync: everyone sees what others put in or take out
    socket.on('chest:updated', (c: { key: string; slots: ChestSlots }) => {
      if (!c?.key || !Array.isArray(c.slots)) return;
      setChests((prev) => {
        const next = { ...prev, [c.key]: c.slots };
        saveLocalChests(next);
        return next;
      });
    });

    // Clan join requests (owner only) and invitations (owner sends)
    socket.on('clan:request', (req: ClanRequestItem) => {
      if (!req?.playerId) return;
      setClanRequests((prev) =>
        prev.some((r) => r.playerId === req.playerId)
          ? prev.map((r) => (r.playerId === req.playerId ? req : r))
          : [...prev, req],
      );
      showToast(`${req.playerName} klanına qoşulmaq istəyir`);
    });

    socket.on('clan:invited', (inv: ClanInviteItem) => {
      if (!inv?.clanId) return;
      setClanInvite(inv);
      showToast(`${inv.clanName} səni klana dəvət etdi`);
    });

    socket.on('clan:request_result', (d: { accepted?: boolean; clanId?: string; clanName?: string }) => {
      setAppliedClanIds([]);
      if (d?.accepted && d.clanId && d.clanName) {
        applyClanLocal(d.clanId, d.clanName);
      } else {
        showToast('Klan istəyin rədd edildi');
      }
    });

    socket.on('clan:invite_result', (d: { targetName?: string; accepted?: boolean; clanName?: string }) => {
      if (d?.accepted && d.targetName) showToast(`${d.targetName} dəvəti qəbul etdi!`);
      void loadAllClans().then(setClans).catch(() => {});
    });

    socket.on('chat:msg', (msg: ChatMsgItem) => {
      setChatMessages((prev) => [...prev.slice(-60), msg]);
      if (!chatOpenRef.current) setUnreadChat((n) => n + 1);
    });

    socket.on('raid:alert', (a: { attackerId: string; attackerName: string; attackerClan: string; kind: 'bed_destroyed' | 'house_damaged' }) => {
      setRaidAlerts((prev) => [
        ...prev,
        {
          id: `live_${Date.now()}`,
          victimId: identity.playerId,
          attackerId: a.attackerId,
          attackerName: a.attackerName,
          attackerClan: a.attackerClan,
          kind: a.kind,
          count: 1,
          seen: false,
        },
      ]);
    });

    socket.on(
      'player:damaged',
      (d: { hp: number; attackerName: string; dirX: number; dirZ: number }) => {
        if (isOwner && ownerGodRef.current) return;
        const nextHp = Math.max(0, Math.min(100, d.hp));
        setHurtFlash(true);
        if (hurtTimerRef.current !== null) window.clearTimeout(hurtTimerRef.current);
        hurtTimerRef.current = window.setTimeout(() => setHurtFlash(false), 260);
        engine.applyKnockback(d.dirX, d.dirZ);
        sfx.playHit();

        // Taking damage cancels the 5 second return-to-bed channel
        if (bedReturnActiveRef.current) {
          cancelBedReturn();
          showToast(tRef.current.returnBedCancelled);
        }

        if (nextHp <= 0) {
          // Dead: keep HP at 0, go back to the lobby. Respawn happens when Join is pressed again.
          hpRef.current = 0;
          setHp(0);
          deathPosRef.current = engine.getPlayerPosition();
          cancelBedReturn();
          setInLobby(true);
          showToast(tRef.current.diedLobby);
        } else {
          hpRef.current = nextHp;
          setHp(nextHp);
          showToast(`${d.attackerName}: ${tRef.current.damagedBy} (${nextHp}/100)`);
        }
      },
    );

    socket.on('player:killed', (d: { socketId?: string; victimName?: string }) => {
      if (d?.socketId && d.socketId !== socket.id && d.victimName) {
        showToast(`${d.victimName} öldürüldü!`);
      }
    });

    socket.on('player:healed', (d: { hp?: number }) => {
      const nextHp = Math.max(1, Math.min(100, Number(d?.hp ?? 100)));
      hpRef.current = nextHp;
      setHp(nextHp);
      showToast('Canınız bərpa edildi!');
    });

    socket.on('owner:kicked', (d: { reason?: string }) => {
      joinRequestedRef.current = false;
      hasJoinedWorldRef.current = false;
      showToast(d?.reason || 'Oyun sahibi tərəfindən çıxarıldınız.');
      setInLobby(true);
    });

    socket.on('owner:bans_list', (list?: Array<{ playerId: string; name: string; until: number }>) => {
      setOwnerBans(
        Array.isArray(list)
          ? list.map((b) => ({ playerId: String(b.playerId), name: String(b.name || b.playerId), until: Number(b.until) || 0 }))
          : [],
      );
    });

    socket.on('owner:banned', (d: { until?: number; reason?: string }) => {
      joinRequestedRef.current = false;
      hasJoinedWorldRef.current = false;
      const until = typeof d?.until === 'number' ? d.until : Date.now() + 60 * 60_000;
      setBanInfo({ until, reason: d?.reason || 'Oyun sahibi səni serverdən qadağan etdi.' });
      setInLobby(true);
    });

    socket.on('ban:blocked', (d: { until?: number; remainingMs?: number }) => {
      joinRequestedRef.current = false;
      hasJoinedWorldRef.current = false;
      setLoadingWorld(false);
      const until = typeof d?.until === 'number' ? d.until : Date.now() + (Number(d?.remainingMs) || 60 * 60_000);
      setBanInfo({ until, reason: 'Serverdən qadağan olunmusan.' });
      setInLobby(true);
    });

    socket.on('clan:kicked', (d: { reason?: string }) => {
      const hadClanId = profileRef.current.clanId;
      setClanId('');
      setClanName('');
      profileRef.current = { ...profileRef.current, clanId: '', clanName: '' };
      void savePlayerProfile({
        playerId: identity.playerId,
        name: profileRef.current.name,
        clanId: '',
        clanName: '',
        skin: profileRef.current.skin,
        hasBed: homeBedRef.current.hasBed,
        bedX: homeBedRef.current.x,
        bedY: homeBedRef.current.y,
        bedZ: homeBedRef.current.z,
      });
      if (hadClanId) void updateClanMemberCount(hadClanId, -1).catch(() => {});
      void loadAllClans().then(setClans).catch(() => {});
      showToast(d?.reason || 'Admin səni klandan çıxardı.');
    });

    socket.on(
      'player:hit_confirm',
      (d: { targetName: string; targetHp: number; targetSocketId?: string; dirX?: number; dirZ?: number }) => {
        showToast(`${d.targetName}: ${d.targetHp}/100 HP`);
        if (d.targetSocketId && typeof d.dirX === 'number' && typeof d.dirZ === 'number') {
          engine.knockbackRemotePlayer(d.targetSocketId, d.dirX, d.dirZ);
        }
      },
    );

    // Proximity voice spatial attenuation + house wall occlusion loop (6 Hz)
    // Runs even with the mic off so everyone can hear nearby speakers.
    const audioTimer = window.setInterval(() => {
      const myPos = engine.getPlayerPosition();
      const speakers = Array.from(remotePosRef.current.values());
      voice.updateSpatialAudio(
        { x: myPos.x, y: myPos.y + 1.56, z: myPos.z },
        speakers,
        (ax, ay, az, bx, by, bz) => engine.countSolidBlocksBetween(ax, ay, az, bx, by, bz),
      );
    }, 160);

    // 3. Load shared persistent world, player profile, permanent clans, beds & unseen raids from Firebase
    void (async () => {
      const online = await testConnection();
      if (!online) {
        worldLoadReadyRef.current = true;
        return;
      }
      try {
        const [sharedChunks, myProf, clanList, allBeds, unseen, worldObjs] = await Promise.all([
          loadSharedChunks(identity.playerId),
          loadPlayerProfile(identity.playerId),
          loadAllClans(),
          loadAllPlayerBeds(),
          loadUnseenRaids(identity.playerId),
          loadAllWorldObjects(identity.playerId),
        ]);

        setClans(clanList);
        bedOwnersRef.current = allBeds;

        // Merge the single shared cloud world on top of local data (never drop local builds)
        if (Object.keys(sharedChunks).length > 0) {
          engine.mergeDeltas(sharedChunks);
        }
        // Repair cloud save: upload any chunk that exists only locally or differs from cloud
        try {
          const mergedAll = engine.exportChunkDeltas();
          const toUpload = new Map<string, Map<number, number>>();
          for (const key of Object.keys(mergedAll)) {
            if (sharedChunks[key] !== mergedAll[key]) {
              toUpload.set(key, engine.getChunkDeltaMap(key));
            }
          }
          if (toUpload.size > 0) {
            await saveSharedDirtyChunks(identity.playerId, toUpload);
          }
          saveLocalDeltas(mergedAll, identity.playerId);
        } catch {
          // Offline: local backup stays
        }

        const sharedChests: Record<string, ChestSlots> = {};
        for (const [key, value] of Object.entries(worldObjs.chests)) {
          if (!Array.isArray(value)) continue;
          const [cx, cy, cz] = key.split(',').map(Number);
          const bid = engine.getBlockIdAt(cx, cy, cz);
          if (bid === BLOCK_ID.CHEST || bid === BLOCK_ID.BIG_CHEST) {
            sharedChests[key] = value as ChestSlots;
          }
        }
        setChests(sharedChests);
        saveLocalChests(sharedChests);

        for (const key of Object.keys(signsRef.current)) {
          if (!(key in worldObjs.signs)) engine.removeSignSprite(key);
        }
        const sharedSigns: Record<string, SignRecord> = {};
        for (const [key, value] of Object.entries(worldObjs.signs)) {
          const rec = value as SignRecord;
          if (rec && rec.text) {
            sharedSigns[key] = rec;
            engine.upsertSignSprite(rec);
          }
        }
        setSigns(sharedSigns);
        saveLocalSigns(sharedSigns);

        for (const rec of Object.values(flags)) {
          if (!(rec.key in worldObjs.flags)) engine.removeFlagSprite(rec.key);
        }
        const sharedFlags: Record<string, FlagRecord> = {};
        for (const [key, value] of Object.entries(worldObjs.flags)) {
          const rec = value as FlagRecord;
          // Skip ghost flags whose block no longer exists in the world
          if (rec && rec.clanName && engine.getBlockIdAt(rec.wx, rec.wy, rec.wz) === BLOCK_ID.CLAN_FLAG) {
            sharedFlags[key] = rec;
            engine.upsertFlagSprite(rec);
          } else {
            engine.removeFlagSprite(key);
          }
        }
        setFlags(sharedFlags);
        saveLocalFlags(sharedFlags);

        if (myProf) {
          setPlayerName(identity.fromTelegram ? identity.name : myProf.name || identity.name);
          setNameDraft(identity.fromTelegram ? identity.name : myProf.name || identity.name);
          setClanId(myProf.clanId);
          setClanName(myProf.clanName);
          const restoredEco = parseEconomy(myProf.economyJson);
          if (restoredEco) {
            const finalEco: PlayerEconomy = isOwner
              ? {
                  ...restoredEco,
                  coins: Math.max(restoredEco.coins, 999999),
                  pickaxeTier: 3,
                  swordTier: 3,
                  armorTier: 3,
                }
              : restoredEco;
            setEconomy(finalEco);
            saveEconomy(finalEco);
          }
          if (myProf.skin) {
            const parsed = parseAvatarColors(myProf.skin, identity.playerId);
            setAvatarColors(parsed);
            engine.setLocalAvatarColors(parsed);
          }
          if (myProf.hasBed) {
            setHomeBed({ hasBed: true, x: myProf.bedX, y: myProf.bedY, z: myProf.bedZ });
            engine.spawnSafelyNear(myProf.bedX, myProf.bedY, myProf.bedZ);
          }
          socket.emit('player:meta', {
            name: identity.fromTelegram ? identity.name : myProf.name,
            clanName: myProf.clanName,
            skin: myProf.skin || profileRef.current.skin,
            hasBed: myProf.hasBed,
            bedX: myProf.bedX,
            bedY: myProf.bedY,
            bedZ: myProf.bedZ,
          });
        } else {
          // Register player profile on first entry
          await savePlayerProfile({
            playerId: identity.playerId,
            name: identity.name,
            clanId: '',
            clanName: '',
            skin: profileRef.current.skin,
            economyJson: serializeEconomy(economyRef.current),
            hasBed: false,
            bedX: 0,
            bedY: 23,
            bedZ: 0,
          });
        }
        cloudLoadedRef.current = true;
        worldLoadReadyRef.current = true;

        if (unseen.length > 0) setRaidAlerts(unseen);
      } catch (err) {
        console.error('Cloud world data could not be loaded; using local data.', err);
        showToast('Bulud dünya məlumatları yüklənmədi; lokal yaddaş istifadə olunur.');
        worldLoadReadyRef.current = true;
      }
    })();

    const flushOnExit = () => {
      void flushSave();
    };
    window.addEventListener('pagehide', flushOnExit);
    document.addEventListener('visibilitychange', flushOnExit);

    return () => {
      window.removeEventListener('pagehide', flushOnExit);
      document.removeEventListener('visibilitychange', flushOnExit);
      window.clearInterval(audioTimer);
      if (loadingTimerRef.current !== null) window.clearTimeout(loadingTimerRef.current);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (bedTimerRef.current !== null) window.clearInterval(bedTimerRef.current);
      if (hurtTimerRef.current !== null) window.clearTimeout(hurtTimerRef.current);
      for (const ft of fruitTimersRef.current) window.clearTimeout(ft);
      fruitTimersRef.current = [];
      void flushSave();
      voice.dispose();
      socket.disconnect();
      joinServerRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setSelectedBlock(activeBlockId);
  }, [activeBlockId]);

  useEffect(() => {
    engineRef.current?.setControlsSuspended(
      inLobby ||
        catalogOpen ||
        settingsOpen ||
        clanOpen ||
        chatOpen ||
        outfitOpen ||
        marketOpen ||
        inventoryOpen ||
        Boolean(activeChestKey) ||
        Boolean(activeSignCoords) ||
        editingHud,
    );
  }, [inLobby, catalogOpen, settingsOpen, clanOpen, chatOpen, outfitOpen, marketOpen, inventoryOpen, activeChestKey, activeSignCoords, editingHud]);

  // 3-Second Bed Save Logic
  const startBedSave = useCallback(() => {
    const targetBed = stats.lookingAtBed;
    if (!targetBed || bedTimerRef.current !== null) return;
    setBedSavingPct(0);
    const start = performance.now();
    const duration = 3000;

    bedTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - start;
      const pct = Math.min(100, Math.round((elapsed / duration) * 100));
      setBedSavingPct(pct);

      if (elapsed >= duration) {
        if (bedTimerRef.current !== null) window.clearInterval(bedTimerRef.current);
        bedTimerRef.current = null;
        setBedSavingPct(null);

        const nextBed = { hasBed: true, x: targetBed.x, y: targetBed.y, z: targetBed.z };
        setHomeBed(nextBed);

        const profile: PlayerProfile = {
          playerId: identity.playerId,
          name: profileRef.current.name,
          clanId: profileRef.current.clanId,
          clanName: profileRef.current.clanName,
          skin: profileRef.current.skin,
          hasBed: true,
          bedX: targetBed.x,
          bedY: targetBed.y,
          bedZ: targetBed.z,
        };

        void savePlayerProfile(profile).then(() => {
          showToast(tRef.current.bedSaved);
          socketRef.current?.emit('player:meta', {
            hasBed: true,
            bedX: targetBed.x,
            bedY: targetBed.y,
            bedZ: targetBed.z,
          });
        });
      }
    }, 60);
  }, [stats.lookingAtBed, identity.playerId, showToast]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA';
      if (e.code === 'Escape') {
        setCatalogOpen(false);
        setSettingsOpen(false);
        setClanOpen(false);
        setChatOpen(false);
        setOutfitOpen(false);
        setMarketOpen(false);
        setInventoryOpen(false);
        setActiveChestKey(null);
        setActiveSignCoords(null);
        setEditingHud(false);
        return;
      }
      if (typing) return;

      if (inLobby) return;
      if (e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        setSettingsOpen(false);
        setClanOpen(false);
        setChatOpen(false);
        setOutfitOpen(false);
        setMarketOpen(false);
        setInventoryOpen(false);
        setActiveChestKey(null);
        setActiveSignCoords(null);
        setCatalogOpen((v) => !v);
        return;
      }
      if (e.code === 'KeyT' && !e.repeat) {
        e.preventDefault();
        setCatalogOpen(false);
        setSettingsOpen(false);
        setClanOpen(false);
        setOutfitOpen(false);
        setMarketOpen(false);
        setInventoryOpen(false);
        setActiveChestKey(null);
        setActiveSignCoords(null);
        setChatOpen((v) => !v);
        return;
      }
      if (e.code === 'KeyB' && !e.repeat && stats.lookingAtBed) {
        startBedSave();
        return;
      }
      if (
        catalogOpen ||
        settingsOpen ||
        clanOpen ||
        chatOpen ||
        outfitOpen ||
        marketOpen ||
        inventoryOpen ||
        Boolean(activeChestKey) ||
        Boolean(activeSignCoords) ||
        editingHud
      ) {
        return;
      }
      if (e.code.startsWith('Digit')) {
        const num = Number(e.code.slice(5));
        if (num >= 1 && num <= HOTBAR_SLOTS) {
          const idx = num - 1;
          setActiveSlot(idx);
          const def = BLOCKS[hotbar[idx]];
          if (def) showToast(def.name);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (
        catalogOpen ||
        settingsOpen ||
        clanOpen ||
        chatOpen ||
        outfitOpen ||
        marketOpen ||
        inventoryOpen ||
        Boolean(activeChestKey) ||
        Boolean(activeSignCoords) ||
        editingHud
      ) {
        return;
      }
      const dir = e.deltaY > 0 ? 1 : -1;
      setActiveSlot((prev) => {
        const next = (prev + dir + HOTBAR_SLOTS) % HOTBAR_SLOTS;
        const def = BLOCKS[hotbar[next]];
        if (def) showToast(def.name);
        return next;
      });
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [
    inLobby,
    catalogOpen,
    settingsOpen,
    clanOpen,
    chatOpen,
    outfitOpen,
    marketOpen,
    inventoryOpen,
    activeChestKey,
    activeSignCoords,
    editingHud,
    hotbar,
    showToast,
    stats.lookingAtBed,
    startBedSave,
  ]);

  const handleToggleMic = async () => {
    const voice = voiceRef.current;
    if (!voice) return;
    const isNowActive = await voice.toggleMic();
    setMicOn(isNowActive);
    if (isNowActive) {
      showToast(tRef.current.micOn);
      remotePosRef.current.forEach((_v, sid) => {
        void voice.connectToPeer(sid);
      });
    } else {
      showToast(tRef.current.micOff);
    }
  };

  const grantClanFlag = useCallback(() => {
    setEconomy((prev) => {
      const next: PlayerEconomy = {
        ...prev,
        bag: { ...prev.bag, clan_flag: (prev.bag.clan_flag ?? 0) + 1 },
      };
      saveEconomy(next);
      return next;
    });
    setHotbar((prev) => {
      if (prev.includes(BLOCK_ID.CLAN_FLAG)) return prev;
      const copy = [...prev];
      copy[copy.length - 1] = BLOCK_ID.CLAN_FLAG;
      return copy;
    });
  }, []);

  const handleCreateClan = async (rawName: string) => {
    if (economyRef.current.coins < CLAN_CREATE_COST) {
      throw new Error(`Klan yaratmaq üçün ${CLAN_CREATE_COST} qızıl lazımdır.`);
    }
    const created = await createPermanentClan(rawName, identity.playerId, playerName);
    setEconomy((prev) => {
      const next: PlayerEconomy = { ...prev, coins: Math.max(0, prev.coins - CLAN_CREATE_COST) };
      saveEconomy(next);
      return next;
    });
    setClanId(created.clanId);
    setClanName(created.name);
    grantClanFlag();
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId: created.clanId,
      clanName: created.name,
      skin: profileRef.current.skin,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { clanName: created.name });
    setClans(await loadAllClans());
    showToast(`🚩 Klan yaradıldı: ${created.name} • Bayraq verildi!`);
  };

  // Joining is request-only: the clan owner sees the request and accepts or rejects it
  const handleApplyClan = (clan: ClanRecord) => {
    if (clanId) return;
    // Creator of a clan can always rejoin immediately without sending a request to themselves
    if (clan.ownerId === identity.playerId) {
      setClanId(clan.clanId);
      setClanName(clan.name);
      setAppliedClanIds([]);
      grantClanFlag();
      void updateClanMemberCount(clan.clanId, 1).catch(() => {});
      void savePlayerProfile({
        playerId: identity.playerId,
        name: playerName,
        clanId: clan.clanId,
        clanName: clan.name,
        skin: profileRef.current.skin,
        hasBed: homeBed.hasBed,
        bedX: homeBed.x,
        bedY: homeBed.y,
        bedZ: homeBed.z,
      });
      socketRef.current?.emit('player:meta', { clanName: clan.name });
      void loadAllClans().then(setClans).catch(() => {});
      showToast(`🚩 ${clan.name} klanına qayıtdın!`);
      return;
    }
    socketRef.current?.emit('clan:apply', { clanId: clan.clanId, clanName: clan.name, ownerId: clan.ownerId });
    setAppliedClanIds((prev) => (prev.includes(clan.clanId) ? prev : [...prev, clan.clanId]));
    showToast(`${clan.name} klanına istək göndərildi`);
  };

  const handleApproveRequest = async (req: ClanRequestItem) => {
    const targetClanId = req.clanId || clanId;
    if (!targetClanId) return;
    await updateClanMemberCount(targetClanId, 1).catch(() => {});
    socketRef.current?.emit('clan:request_response', {
      targetPlayerId: req.playerId,
      accepted: true,
      clanId: targetClanId,
      clanName: req.clanName || clanName,
    });
    setClanRequests((prev) => prev.filter((r) => r.playerId !== req.playerId));
    setClans(await loadAllClans().catch(() => clans));
    showToast(`${req.playerName} klana qəbul edildi!`);
  };

  const handleRejectRequest = (req: ClanRequestItem) => {
    socketRef.current?.emit('clan:request_response', {
      targetPlayerId: req.playerId,
      accepted: false,
      clanId: req.clanId || clanId,
      clanName: req.clanName || clanName,
    });
    setClanRequests((prev) => prev.filter((r) => r.playerId !== req.playerId));
  };

  const handleInvitePlayer = (player: OnlinePlayerItem) => {
    if (!clanId) return;
    socketRef.current?.emit('clan:invite', {
      targetPlayerId: player.playerId,
      clanId,
      clanName,
    });
    showToast(`${player.name} klana dəvət edildi`);
  };

  const handleRespondInvite = async (accepted: boolean) => {
    const inv = clanInvite;
    if (!inv) return;
    setClanInvite(null);
    socketRef.current?.emit('clan:invite_response', {
      ownerId: inv.ownerId,
      clanId: inv.clanId,
      accepted,
    });
    if (!accepted) return;
    if (clanId && clanId !== inv.clanId) {
      await updateClanMemberCount(clanId, -1).catch(() => {});
    }
    await updateClanMemberCount(inv.clanId, 1).catch(() => {});
    setClanId(inv.clanId);
    setClanName(inv.clanName);
    setAppliedClanIds([]);
    grantClanFlag();
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId: inv.clanId,
      clanName: inv.clanName,
      skin: profileRef.current.skin,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { clanName: inv.clanName });
    setClans(await loadAllClans());
    showToast(`🚩 ${inv.clanName} klanına qoşuldun • Bayraq verildi!`);
  };

  const handleLeaveClan = async () => {
    setClanRequests((prev) => prev.filter((r) => r.clanId !== clanId));
    if (!clanId) return;
    const myClan = clans.find((c) => c.clanId === clanId);
    const iAmOwner = Boolean(myClan && myClan.ownerId === identity.playerId);
    if (iAmOwner) {
      // Owner leaves: the clan closes right away
      await deleteClanById(clanId).catch(() => {});
    } else {
      await updateClanMemberCount(clanId, -1).catch(() => {});
    }
    setClanId('');
    setClanName('');
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId: '',
      clanName: '',
      skin: profileRef.current.skin,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { clanName: '' });
    setClans(await loadAllClans().catch(() => clans));
    showToast(iAmOwner ? '🚫 Klan bağlandı' : 'Klandan çıxdın');
  };

  // Admin: close any clan right away
  const handleDeleteClan = async (clan: ClanRecord) => {
    await deleteClanById(clan.clanId).catch(() => {});
    if (clanId === clan.clanId) {
      setClanId('');
      setClanName('');
      await savePlayerProfile({
        playerId: identity.playerId,
        name: playerName,
        clanId: '',
        clanName: '',
        skin: profileRef.current.skin,
        hasBed: homeBed.hasBed,
        bedX: homeBed.x,
        bedY: homeBed.y,
        bedZ: homeBed.z,
      });
      socketRef.current?.emit('player:meta', { clanName: '' });
    }
    setClans(await loadAllClans().catch(() => clans.filter((c) => c.clanId !== clan.clanId)));
    showToast(`🚫 ${clan.name} klanı bağlandı`);
  };

  // Admin: remove any online player from their clan
  const handleKickFromClan = async (player: OnlinePlayerItem) => {
    const targetClan = clans.find((c) => c.name === player.clanName);
    socketRef.current?.emit('owner:clan_kick', { targetPlayerId: player.playerId });
    if (targetClan) await updateClanMemberCount(targetClan.clanId, -1).catch(() => {});
    await clearPlayerClan(player.playerId).catch(() => {});
    setClans(await loadAllClans().catch(() => clans));
    showToast(`${player.name} klandan çıxarıldı`);
  };

  const handleSaveName = async () => {
    const clean = saveLocalPlayerName(nameDraft);
    setPlayerName(clean);
    setNameDraft(clean);
    await savePlayerProfile({
      playerId: identity.playerId,
      name: clean,
      clanId,
      clanName,
      skin: profileRef.current.skin,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { name: clean });
    showToast(`Ad yeniləndi: ${clean}`);
  };

  const handleDismissRaids = async () => {
    const persisted = raidAlerts.filter((a) => !a.id.startsWith('live_'));
    setRaidAlerts([]);
    if (persisted.length > 0) await markRaidsSeen(persisted);
  };

  const handleSaveOutfit = async () => {
    const skinStr = serializeAvatarColors(avatarColors);
    setOutfitOpen(false);
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId,
      clanName,
      skin: skinStr,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { skin: skinStr });
    showToast(tRef.current.outfitSaved);
  };

  const handleToggleThirdPerson = () => {
    const tp = engineRef.current?.toggleThirdPerson() ?? false;
    setStats((s) => ({ ...s, thirdPerson: tp }));
    showToast(tp ? tRef.current.thirdPersonOn : tRef.current.firstPersonOn);
  };

  const cancelBedReturn = useCallback(() => {
    if (bedReturnTimerRef.current !== null) {
      window.clearInterval(bedReturnTimerRef.current);
      bedReturnTimerRef.current = null;
    }
    bedReturnActiveRef.current = false;
    setBedReturnPct(null);
  }, []);

  const startBedReturn = useCallback(() => {
    cancelBedReturn();
    bedReturnActiveRef.current = true;
    const durationMs = 5000;
    const started = Date.now();
    setBedReturnPct(0);
    bedReturnTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - started;
      const pct = Math.min(100, Math.round((elapsed / durationMs) * 100));
      setBedReturnPct(pct);
      if (elapsed >= durationMs) {
        if (bedReturnTimerRef.current !== null) {
          window.clearInterval(bedReturnTimerRef.current);
          bedReturnTimerRef.current = null;
        }
        bedReturnActiveRef.current = false;
        setBedReturnPct(null);
        const bed = homeBedRef.current;
        if (bed.hasBed) {
          engineRef.current?.spawnSafelyNear(bed.x, bed.y, bed.z);
          showToast(tRef.current.returnBed);
        } else {
          engineRef.current?.teleportHome();
          showToast(tRef.current.returnHome);
        }
      }
    }, 100);
  }, [cancelBedReturn, showToast]);

  const handleEnterWorld = () => {
    if (banInfo && banInfo.until > Date.now()) return;
    sfx.unlock();
    // Fullscreen must be requested inside this tap/click gesture
    ensureFullscreen();
    tryLockLandscape();
    applyScreenRotation();
    if (loadingWorld) return;
    setLoadingWorld(true);
    setLoadPct(0);
    const started = Date.now();
    const finishEnter = () => {
      loadingTimerRef.current = null;
      const eng = engineRef.current;
      if (hpRef.current <= 0 && eng) {
        // Coming back after death: saved bed, otherwise 150 blocks away from where we died
        const bed = homeBedRef.current;
        if (bed.hasBed) {
          eng.spawnSafelyNear(bed.x, bed.y, bed.z);
        } else {
          const base = deathPosRef.current ?? eng.getPlayerPosition();
          const angle = Math.random() * Math.PI * 2;
          const tx = Math.max(-1530, Math.min(1529, base.x + Math.cos(angle) * 150));
          const tz = Math.max(-1530, Math.min(1529, base.z + Math.sin(angle) * 150));
          eng.spawnSafelyNear(tx, 45, tz);
        }
        hpRef.current = 100;
        setHp(100);
        deathPosRef.current = null;
        const respawnPos = eng.getPlayerPosition();
        socketRef.current?.emit('player:move', {
          ...respawnPos,
          yaw: 0,
          pitch: 0,
          moving: false,
          speaking: voiceRef.current?.isEnabled() && !voiceRef.current?.isMuted(),
        });
        socketRef.current?.emit('player:respawn', respawnPos);
        showToast(tRef.current.respawned);
      }
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setLoadingWorld(false);
          setInLobby(false);
          window.setTimeout(() => {
            if (!isTouch) {
              engineRef.current?.requestPointerLock();
            }
          }, 80);
        });
      });
    };
    const step = () => {
      const eng = engineRef.current;
      if (!eng) {
        loadingTimerRef.current = null;
        setLoadingWorld(false);
        return;
      }
      if (!worldLoadReadyRef.current) {
        loadingTimerRef.current = window.setTimeout(step, 100);
        return;
      }
      joinRequestedRef.current = true;
      joinServerRef.current?.();
      if (!worldSnapshotReceivedRef.current) {
        loadingTimerRef.current = window.setTimeout(step, 100);
        return;
      }
      eng.preloadStep(isTouch ? 4 : 6);
      const pct = eng.getChunkLoadProgress();
      setLoadPct(Math.min(1, pct));
      if (pct >= 1 || Date.now() - started > 20000) {
        finishEnter();
        return;
      }
      loadingTimerRef.current = window.setTimeout(step, 30);
    };
    step();
  };

  const handlePrepareMobileScreen = () => {
    ensureFullscreen();
    tryLockLandscape();
    applyScreenRotation();
  };

  const handleSell = (itemId: ItemId) => {
    const qty = economyRef.current.bag[itemId] ?? 0;
    const price = ITEMS[itemId]?.sellPrice ?? 0;
    if (qty <= 0 || price <= 0) return;
    const earned = qty * price;
    setEconomy((prev) => {
      const next: PlayerEconomy = {
        ...prev,
        coins: prev.coins + earned,
        bag: { ...prev.bag, [itemId]: 0 },
      };
      saveEconomy(next);
      return next;
    });
    sfx.playCoin();
    showToast(`+$${earned} qazandın!`);
  };

  const handleBuy = (product: ShopProduct) => {
    const costGold = product.costGold ?? 0;
    const costDiamond = product.costDiamond ?? 0;
    const eco = economyRef.current;
    if (!isOwner) {
      if (product.price > 0 && eco.coins < product.price) return;
      if (costGold > 0 && (eco.bag.gold ?? 0) < costGold) return;
      if (costDiamond > 0 && (eco.bag.diamond ?? 0) < costDiamond) return;
    }
    setEconomy((prev) => {
      const next: PlayerEconomy = {
        ...prev,
        coins: isOwner ? Math.max(prev.coins, 999999) : Math.max(0, prev.coins - (product.price > 0 ? product.price : 0)),
        bag: { ...prev.bag },
      };
      if (!isOwner) {
        if (costGold > 0) next.bag.gold = Math.max(0, (next.bag.gold ?? 0) - costGold);
        if (costDiamond > 0) next.bag.diamond = Math.max(0, (next.bag.diamond ?? 0) - costDiamond);
      }
      if (product.kind === 'pickaxe' && product.tier) {
        next.pickaxeTier = Math.max(next.pickaxeTier, product.tier) as PlayerEconomy['pickaxeTier'];
      } else if (product.kind === 'sword' && product.tier) {
        next.swordTier = Math.max(next.swordTier, product.tier) as PlayerEconomy['swordTier'];
      } else if (product.kind === 'armor' && product.tier) {
        next.armorTier = Math.max(next.armorTier, product.tier) as PlayerEconomy['armorTier'];
        socketRef.current?.emit('player:armor', { tier: next.armorTier });
      } else if (product.kind === 'item' && product.itemId) {
        next.bag[product.itemId] = (next.bag[product.itemId] ?? 0) + (product.qty ?? 1);
      }
      saveEconomy(next);
      return next;
    });
    sfx.playCoin();
    showToast(`${product.name} alındı!`);
  };

  const chestCapacityForKey = (key: string): number => {
    const [x, y, z] = key.split(',').map(Number);
    if (
      Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) &&
      engineRef.current?.getBlockIdAt(x, y, z) === BLOCK_ID.BIG_CHEST
    ) {
      return 40;
    }
    return 20;
  };

  const handleDepositChest = (itemId: ItemId, qty: number) => {
    if (!activeChestKey || qty <= 0) return;
    const currentSlots = chestsRef.current[activeChestKey] ?? createEmptyChest(chestCapacityForKey(activeChestKey));
    const { next: nextSlots, deposited } = depositIntoChest(currentSlots, itemId, qty);
    if (deposited <= 0) {
      showToast('Sandıq doludur!');
      return;
    }
    setChests((prev) => {
      const updated = { ...prev, [activeChestKey]: nextSlots };
      saveLocalChests(updated);
      return updated;
    });
    setEconomy((prev) => {
      const next: PlayerEconomy = {
        ...prev,
        bag: { ...prev.bag, [itemId]: Math.max(0, (prev.bag[itemId] ?? 0) - deposited) },
      };
      saveEconomy(next);
      return next;
    });
    sfx.playChest();
    socketRef.current?.emit('chest:update', { key: activeChestKey, slots: nextSlots });
    void saveWorldObject('chest', activeChestKey, nextSlots, identity.playerId).catch((err) => {
      console.error('Cloud chest save failed.', err);
    });
  };

  const handleWithdrawChest = (slotIdx: number) => {
    if (!activeChestKey) return;
    const currentSlots = chestsRef.current[activeChestKey] ?? createEmptyChest(chestCapacityForKey(activeChestKey));
    const stack = currentSlots[slotIdx];
    if (!stack) return;
    const nextSlots = currentSlots.map((s, i) => (i === slotIdx ? null : s));
    setChests((prev) => {
      const updated = { ...prev, [activeChestKey]: nextSlots };
      saveLocalChests(updated);
      return updated;
    });
    setEconomy((prev) => {
      const next: PlayerEconomy = {
        ...prev,
        bag: { ...prev.bag, [stack.itemId]: (prev.bag[stack.itemId] ?? 0) + stack.qty },
      };
      saveEconomy(next);
      return next;
    });
    sfx.playChest();
    socketRef.current?.emit('chest:update', { key: activeChestKey, slots: nextSlots });
    void saveWorldObject('chest', activeChestKey, nextSlots, identity.playerId).catch((err) => {
      console.error('Cloud chest save failed.', err);
    });
  };

  const handleSaveSign = (data: { text: string; size: 'sm' | 'md' | 'lg'; color: string; bgColor: string }) => {
    if (!activeSignCoords) return;
    const { wx, wy, wz } = activeSignCoords;
    const key = `${wx},${wy},${wz}`;
    const rec: SignRecord = {
      key,
      wx,
      wy,
      wz,
      text: data.text,
      size: data.size,
      color: data.color,
      bgColor: data.bgColor,
      ownerId: identity.playerId,
    };
    setSigns((prev) => {
      const next = { ...prev, [key]: rec };
      saveLocalSigns(next);
      return next;
    });
    engineRef.current?.upsertSignSprite(rec);
    socketRef.current?.emit('sign:set', rec);
    void saveWorldObject('sign', key, rec, identity.playerId).catch((err) => {
      console.error('Cloud sign save failed.', err);
    });
    setActiveSignCoords(null);
    sfx.playPlace();
    showToast('Tabela saxlanıldı!');
  };

  const handlePickFromCatalog = (blockId: BlockId) => {
    setHotbar((prev) => {
      const copy = [...prev];
      copy[activeSlot] = blockId;
      return copy;
    });
    const def = BLOCKS[blockId];
    if (def) showToast(def.name);
    setCatalogOpen(false);
  };

  const filteredCatalog = useMemo(() => {
    const source = isOwner
      ? Object.values(BLOCKS).filter((b) => b.id !== BLOCK_ID.AIR)
      : PLACEABLE_BLOCKS;
    if (catalogTab === 'all') return source;
    return source.filter((b) => b.category === catalogTab);
  }, [catalogTab, isOwner]);

  const anyModal =
    catalogOpen ||
    settingsOpen ||
    clanOpen ||
    chatOpen ||
    outfitOpen ||
    marketOpen ||
    inventoryOpen ||
    ownerOpen ||
    Boolean(activeChestKey) ||
    Boolean(activeSignCoords);

  const openModalExclusive = (target: 'catalog' | 'market' | 'clan' | 'chat' | 'outfit' | 'settings' | 'owner' | 'inventory') => {
    setQuickMenuOpen(false);
    setInventoryOpen(false);
    setCatalogOpen(target === 'catalog' ? (v) => !v : false);
    setMarketOpen(target === 'market' ? (v) => !v : false);
    setInventoryOpen(target === 'inventory' ? (v) => !v : false);
    setClanOpen(target === 'clan' ? (v) => !v : false);
    setChatOpen(target === 'chat' ? (v) => !v : false);
    setOutfitOpen(target === 'outfit' ? (v) => !v : false);
    setSettingsOpen(target === 'settings' ? (v) => !v : false);
    setOwnerOpen(target === 'owner' ? (v) => !v : false);
    setActiveChestKey(null);
    setActiveSignCoords(null);
    if (target === 'clan') void loadAllClans().then(setClans).catch(() => {});
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#1a222d]">
      {/* Isolated WebGL canvas mount */}
      <div ref={containerRef} className="absolute inset-0 h-full w-full" />

      {/* Red vignette flash when hit by another player's axe */}
      {hurtFlash && (
        <div
          className="pointer-events-none fixed inset-0 z-30 transition-opacity duration-200"
          style={{ boxShadow: 'inset 0 0 90px rgba(239,68,68,0.75)' }}
        />
      )}

      {/* Clan invitation banner (owner invited you) */}
      {clanInvite && (
        <div
          className="fixed left-1/2 z-50 w-[92%] max-w-sm -translate-x-1/2 mc-panel rounded-xl border border-red-400/60 p-3 text-white shadow-2xl"
          style={{ top: 'calc(var(--tg-top-inset, 12px) + 54px)' }}
        >
          <div className="text-xs font-semibold">
            <span className="text-red-400 font-bold">{clanInvite.clanName}</span> klanı səni dəvət edir
            <div className="text-[11px] text-white/60 mt-0.5">Sahib: {clanInvite.ownerName}</div>
          </div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => void handleRespondInvite(true)}
              className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              Qəbul et
            </button>
            <button
              type="button"
              onClick={() => void handleRespondInvite(false)}
              className="flex-1 rounded-lg bg-white/10 hover:bg-white/20 py-1.5 text-xs font-semibold text-white/85 cursor-pointer"
            >
              Rədd et
            </button>
          </div>
        </div>
      )}

      {/* Server ban screen (hourly / daily ban by admin) */}
      {banInfo && banInfo.until > banNow && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/92 p-6 text-white">
          <div className="mc-panel w-full max-w-xs rounded-2xl border border-red-500/60 p-5 flex flex-col items-center gap-3 text-center">
            <AlertTriangle className="h-8 w-8 text-red-400" />
            <div className="font-pixel text-sm text-red-400">SERVERDƏN QADAĞAN</div>
            <p className="text-xs text-white/80">{banInfo.reason}</p>
            <div className="w-full rounded-lg bg-black/45 py-2 font-mono-hud text-lg text-red-300">
              {formatBanTime(banInfo.until - banNow)}
            </div>
            <p className="text-[11px] text-white/55">Müddət bitəndə serverə yenidən girə bilərsən.</p>
          </div>
        </div>
      )}

      {/* World loading screen while nearby chunks are prepared */}
      {loadingWorld && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-slate-950/80 p-6 text-white">
          <div className="mc-panel w-full max-w-xs rounded-2xl p-5 flex flex-col items-center gap-3 text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-white/20 border-t-yellow-300" />
            <div className="font-pixel text-xs text-yellow-300">DÜNYA HAZIRLANIR...</div>
            <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
              <div className="h-full bg-emerald-400 transition-all duration-100" style={{ width: `${Math.round(loadPct * 100)}%` }} />
            </div>
            <div className="font-mono-hud text-[11px] text-white/70">{Math.round(loadPct * 100)}%</div>
          </div>
        </div>
      )}

      {/* Fullscreen Lobby Screen */}
      {inLobby && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-gradient-to-b from-slate-950/65 via-slate-900/50 to-slate-950/80 p-5 text-white">
          <div className="mc-panel w-full max-w-sm rounded-2xl border border-white/20 p-6 flex flex-col items-center gap-5 text-center shadow-2xl">
            <div className="space-y-1.5">
              <h1 className="font-pixel text-2xl sm:text-3xl tracking-wider text-yellow-300 drop-shadow-[0_3px_0_rgba(0,0,0,0.8)]">
                CRAFTWORLD
              </h1>
              <p className="text-xs text-white/75">{t.playSubtitle}</p>
            </div>

            <div className="w-full rounded-xl bg-black/35 border border-white/15 px-3 py-2 flex items-center justify-between text-xs">
              <span className="truncate font-semibold text-white">
                {clanName && <span className="text-red-400 mr-1.5">{clanName}</span>}
                {playerName}
              </span>
              <span className="flex items-center gap-1 text-sky-300 font-mono-hud shrink-0 ml-2">
                <Users className="h-3.5 w-3.5" /> {onlineCount}
              </span>
            </div>

            {/* 4-Language Selector Pills */}
            <div className="flex items-center gap-1.5 w-full">
              {LANG_OPTIONS.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleChangeLang(code)}
                  className={`flex-1 rounded-lg py-1.5 text-xs font-bold border cursor-pointer transition-colors ${
                    lang === code
                      ? 'bg-yellow-400 text-slate-950 border-yellow-300'
                      : 'bg-white/10 text-white/80 border-white/15 hover:bg-white/20'
                  }`}
                >
                  {LANG_LABELS[code]}
                </button>
              ))}
            </div>

            {isTouch && (
              <button
                type="button"
                onClick={handlePrepareMobileScreen}
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-sky-200/50 bg-sky-500/15 hover:bg-sky-500/25 py-2.5 text-xs font-bold text-sky-100 transition-colors cursor-pointer"
              >
                <Maximize2 className="h-4 w-4" />
                {t.fullscreenLandscape}
              </button>
            )}

            <button
              type="button"
              onClick={handleEnterWorld}
              className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-emerald-200/80 bg-gradient-to-b from-emerald-500 to-emerald-700 hover:from-emerald-400 hover:to-emerald-600 py-3.5 text-sm font-bold tracking-wide text-white shadow-xl active:scale-[0.98] transition-transform cursor-pointer"
            >
              <Play className="h-5 w-5 fill-current" />
              {t.joinWorld}
            </button>

            <div className="sm:hidden flex items-center gap-1.5 text-[11px] text-white/65">
              <RotateCw className="h-3.5 w-3.5 text-yellow-300 shrink-0" />
              <span>{t.rotateHint}</span>
            </div>
          </div>
        </div>
      )}

      {/* Centered crisp Minecraft crosshair */}
      {!inLobby && !anyModal && !editingHud && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
          <div className="relative h-5 w-5 opacity-90">
            <span className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.85)]" />
            <span className="absolute top-1/2 left-0 w-full h-[2px] -translate-y-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.85)]" />
          </div>
        </div>
      )}

      {/* Top-Left Compact Status Strip (positioned safely below Telegram UI capsule) */}
      {!inLobby && (
        <div
          className="pointer-events-none fixed z-20 flex flex-col gap-1"
          style={{ top: 'var(--tg-top-inset, 12px)', left: 'var(--tg-left-inset, 12px)' }}
        >
          <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-[#12161c]/88 px-2.5 py-1.5 text-[11px] font-mono-hud text-white/95 shadow-md">
            <span className={stats.fps >= 50 ? 'text-emerald-400 font-semibold' : stats.fps >= 30 ? 'text-amber-300 font-semibold' : 'text-red-400 font-semibold'}>
              {stats.fps}
            </span>
            <span className="text-white/25">|</span>
            <span className="flex items-center gap-1 text-white/85">
              <Users className="h-3 w-3 text-white/60" /> {onlineCount}
            </span>
            <span className="text-white/25">|</span>
            <span className="flex items-center gap-1 text-amber-300 font-semibold">
              <Coins className="h-3 w-3" /> {economy.coins}
            </span>
            {stats.nearestFriend && (
              <>
                <span className="text-white/25">|</span>
                <span className="flex items-center gap-1 text-sky-300">
                  <Compass className="h-3 w-3" /> {stats.nearestFriend.dist}m
                </span>
              </>
            )}
          </div>

          {clanName && (
            <div className="self-start rounded-md border border-red-500/35 bg-[#12161c]/70 px-2 py-0.5 text-[10px] font-bold tracking-wide text-red-400">
              {clanName}
            </div>
          )}
          {/* HP bar sits under the clan name, slightly transparent */}
          <div className="self-start flex items-center gap-1.5 rounded-md border border-white/15 bg-[#20252d]/65 px-2 py-0.5">
            <Heart className="h-3 w-3 text-red-500 fill-red-500 shrink-0" />
            <div className="w-28 h-1.5 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full transition-all duration-150 rounded-full"
                style={{
                  width: `${hp}%`,
                  background: hp > 50 ? '#22c55e' : hp > 25 ? '#eab308' : '#ef4444',
                }}
              />
            </div>
            <span className="font-mono-hud text-[9px] font-bold text-white/90 w-9 text-right">{hp}/100</span>
          </div>
        </div>
      )}

      {/* Top-Center Cohesive Grouped Toolbar (mic and buttons menu, safely below Telegram UI capsule) */}
      {!inLobby && (
        <div
          className="fixed z-20 flex items-center divide-x-2 divide-[#0b0e12] mc-toolbar overflow-hidden"
          style={{ top: 'var(--tg-top-inset, 12px)', left: '50%', transform: 'translateX(-50%)' }}
        >
          <button
            type="button"
            onClick={() => openModalExclusive('catalog')}
            title={`${t.blocks} (E)`}
            className={`flex h-9 w-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1.5 text-xs font-medium cursor-pointer transition-colors ${
              catalogOpen ? 'bg-white/15 text-amber-300' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <Grid2x2 className="h-4 w-4" />
            <span className="hidden lg:inline">{t.blocks}</span>
          </button>

          <button
            type="button"
            onClick={() => setQuickMenuOpen((v) => !v)}
            title="Market / Chat"
            className={`relative flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              quickMenuOpen || marketOpen || chatOpen
                ? 'bg-white/15 text-amber-300'
                : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <Menu className="h-4 w-4" />
            {unreadChat > 0 && !chatOpen && (
              <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleMic()}
            title={micOn ? t.micOn : t.micOff}
            aria-label={micOn ? t.micOn : t.micOff}
            className={`relative flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              micOn ? 'bg-emerald-600/35 text-emerald-300' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            {micOn && <span className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-emerald-400" />}
          </button>

          <button
            type="button"
            onClick={() => openModalExclusive('inventory')}
            title="Inventory"
            aria-label="Inventory"
            className={`flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              inventoryOpen ? 'bg-white/15 text-amber-300' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <Package className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => openModalExclusive('clan')}
            title={t.clans}
            className={`flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              clanOpen ? 'bg-white/15 text-red-400' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <Shield className="h-4 w-4" />
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={() => openModalExclusive('owner')}
              title="Sahib Paneli"
              className={`flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
                ownerOpen ? 'bg-amber-500/25 text-amber-300' : 'text-amber-400 hover:bg-amber-500/15'
              }`}
            >
              <Crown className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => openModalExclusive('outfit')}
            title={t.outfit}
            className={`hidden sm:flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              outfitOpen ? 'bg-white/15 text-amber-300' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <Palette className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={handleToggleThirdPerson}
            title={`${t.thirdPersonOn} / ${t.firstPersonOn}`}
            className={`hidden sm:flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              stats.thirdPerson ? 'bg-white/15 text-amber-300' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <UserIcon className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={requestBrowserFullscreen}
            title="Fullscreen"
            className="flex h-9 w-9 items-center justify-center text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
          >
            <Maximize2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => openModalExclusive('settings')}
            title={t.settings}
            className={`flex h-9 w-9 items-center justify-center cursor-pointer transition-colors ${
              settingsOpen ? 'bg-white/15 text-amber-300' : 'text-white/85 hover:bg-white/10'
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Market and chat quick menu */}
      {!inLobby && quickMenuOpen && (
        <>
          <button
            type="button"
            aria-label="Bağla"
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => setQuickMenuOpen(false)}
          />
          <div
            className="fixed z-30 flex flex-col gap-1 mc-panel p-1.5"
            style={{
              top: 'calc(var(--tg-top-inset, 12px) + 44px)',
              left: '50%',
              transform: 'translateX(-50%)',
            }}
          >
            <button
              type="button"
              onClick={() => openModalExclusive('market')}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold cursor-pointer transition-colors ${
                marketOpen ? 'bg-white/15 text-amber-300' : 'text-white/90 hover:bg-white/10'
              }`}
            >
              <ShoppingBag className="h-4 w-4" /> Market
            </button>
            <button
              type="button"
              onClick={() => openModalExclusive('chat')}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold cursor-pointer transition-colors ${
                chatOpen ? 'bg-white/15 text-sky-300' : 'text-white/90 hover:bg-white/10'
              }`}
            >
              <MessageSquare className="h-4 w-4" /> {t.chat}
              {unreadChat > 0 && (
                <span className="ml-auto h-2 w-2 rounded-full bg-red-500" />
              )}
            </button>
          </div>
        </>
      )}

      {/* HUD Editor Top Banner */}
      {!inLobby && editingHud && (
        <div
          className="fixed left-1/2 z-30 -translate-x-1/2 mc-panel rounded-xl px-4 py-2 flex items-center gap-3"
          style={{ top: 'calc(var(--tg-top-inset, 12px) + 46px)' }}
        >
          <span className="text-xs font-semibold text-yellow-300 flex items-center gap-1.5">
            <Move className="h-4 w-4" /> {t.dragHint}
          </span>
          <button
            type="button"
            onClick={() => updatePrefs(DEFAULT_HUD_PREFS)}
            className="mc-btn rounded-lg px-2.5 py-1 text-xs text-white/85 cursor-pointer flex items-center gap-1"
          >
            <RotateCcw className="h-3 w-3" /> {t.reset}
          </button>
          <button
            type="button"
            onClick={() => setEditingHud(false)}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1 text-xs font-bold text-white cursor-pointer"
          >
            {t.done}
          </button>
        </div>
      )}

      {/* Context Action Buttons / Bed Save / Toast / 100 HP Bar above Hotbar */}
      {!inLobby && (
        <div
          className="pointer-events-none fixed inset-x-0 z-20 flex flex-col items-center gap-1.5"
          style={{ bottom: 'calc(var(--tg-bottom-inset, 10px) + 56px)' }}
        >
          {bedSavingPct !== null && (
            <div className="mc-panel w-56 rounded-xl p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="flex items-center gap-1.5">
                  <BedDouble className="h-4 w-4 text-red-400" /> {t.savingBed}
                </span>
                <span className="font-mono-hud text-yellow-300">{bedSavingPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                <div className="h-full bg-emerald-400 transition-all duration-75" style={{ width: `${bedSavingPct}%` }} />
              </div>
            </div>
          )}

          {bedReturnPct !== null && (
            <div className="mc-panel w-56 rounded-xl p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="flex items-center gap-1.5">
                  <Home className="h-4 w-4 text-sky-300" /> {t.returningBed}
                </span>
                <span className="font-mono-hud text-yellow-300">{Math.max(0, 5 - Math.floor((bedReturnPct / 100) * 5))}s</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                <div className="h-full bg-sky-400 transition-all duration-100" style={{ width: `${bedReturnPct}%` }} />
              </div>
              <div className="text-center text-[10px] text-white/65">{t.returnBedHint}</div>
            </div>
          )}

          {stats.lookingAtBed && bedSavingPct === null && !anyModal && !editingHud && (
            <button
              type="button"
              onClick={startBedSave}
              className="pointer-events-auto flex items-center gap-2 mc-act mc-act-red px-3.5 py-1.5 text-xs font-bold cursor-pointer"
            >
              <BedDouble className="h-4 w-4" /> {t.saveBed} [B]
            </button>
          )}

          {stats.lookingAtChest && !anyModal && !editingHud && (
            <button
              type="button"
              onClick={() => setActiveChestKey(`${stats.lookingAtChest!.x},${stats.lookingAtChest!.y},${stats.lookingAtChest!.z}`)}
              className="pointer-events-auto flex items-center gap-2 mc-act mc-act-gold px-3.5 py-1.5 text-xs font-bold cursor-pointer"
            >
              <Package className="h-4 w-4" /> Sandığı Aç
            </button>
          )}

          {stats.lookingAtSign && !anyModal && !editingHud && (
            <button
              type="button"
              onClick={() => setActiveSignCoords({ wx: stats.lookingAtSign!.x, wy: stats.lookingAtSign!.y, wz: stats.lookingAtSign!.z })}
              className="pointer-events-auto flex items-center gap-2 mc-act mc-act-stone px-3.5 py-1.5 text-xs font-bold cursor-pointer"
            >
              <Type className="h-4 w-4" /> Tabelanı Düzəlt
            </button>
          )}

          {toast && <div className="mc-panel rounded-md px-3 py-1 text-xs font-semibold text-white">{toast}</div>}
        </div>
      )}

      {/* Customizable Mobile Controls (stays visible in BOTH portrait AND landscape on touch devices!) */}
      {!inLobby && !anyModal && (editingHud || isTouch) && (
        <TouchPad
          prefs={hudPrefs}
          editing={editingHud}
          breakLabel={t.breakLabel}
          placeLabel={t.placeLabel}
          jumpLabel={t.jumpLabel}
          onUpdatePrefs={updatePrefs}
          onMove={(x, z) => engineRef.current?.setMobileMove(x, z)}
          onJump={(active) => engineRef.current?.setMobileJump(active)}
          onBreak={() => engineRef.current?.breakTarget()}
          onPlace={() => engineRef.current?.placeTarget()}
        />
      )}

      {/* Classic 9-Slot Hotbar */}
      {!inLobby && (
        <div
          className="fixed inset-x-0 z-20 flex justify-center px-2"
          style={{ bottom: 'var(--tg-bottom-inset, 10px)' }}
        >
          <div className="flex items-center gap-0.5 rounded-md bg-[#20252d] p-0.5 border-2 border-[#0b0e12] shadow-[inset_0_2px_0_rgba(255,255,255,0.1),inset_0_-2px_0_rgba(0,0,0,0.45),0_3px_0_#0b0e12]">
            {hotbar.map((blockId, idx) => {
              const def = BLOCKS[blockId];
              const isSelected = idx === activeSlot;
              return (
                <button
                  key={`${idx}-${blockId}`}
                  type="button"
                  onClick={() => {
                    setActiveSlot(idx);
                    if (def) showToast(def.name);
                  }}
                  title={def?.name}
                  className={`relative flex h-7 w-10 sm:h-8 sm:w-11 items-center justify-center rounded-md transition-transform cursor-pointer ${
                    isSelected ? 'mc-slot-active scale-105' : 'mc-slot hover:border-white/40'
                  }`}
                >
                  <img
                    src={atlas.icons[blockId]}
                    alt={def?.name ?? ''}
                    className="h-5 w-5 sm:h-5 sm:w-6 pixelated pointer-events-none"
                    draggable={false}
                  />
                  <span className="absolute left-0.5 top-0 text-[8px] font-mono-hud text-white/60">{idx + 1}</span>
                </button>
              );
            })}
            {/* 6th slot: opens the full block catalog */}
            <button
              type="button"
              onClick={() => openModalExclusive('catalog')}
              title="Bütün bloklar"
              className="relative flex h-7 w-10 sm:h-8 sm:w-11 items-center justify-center rounded-md transition-transform cursor-pointer mc-slot hover:border-white/40"
            >
              <Grid2x2 className="h-4 w-4 text-yellow-300 pointer-events-none" />
              <span className="absolute left-0.5 top-0 text-[8px] font-mono-hud text-white/60">6</span>
            </button>
          </div>
        </div>
      )}

      {/* Raid / House Destruction Attribution Modal */}
      {raidAlerts.length > 0 && !inLobby && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
          <div className="mc-panel w-full max-w-md rounded-xl border-red-400/60 p-5 space-y-4 text-white">
            <div className="flex items-center gap-2 text-red-400">
              <AlertTriangle className="h-6 w-6" />
              <h2 className="font-pixel text-sm">{t.raidTitle}</h2>
            </div>
            <div className="space-y-2 max-h-52 overflow-y-auto">
              {raidAlerts.map((a) => (
                <div key={a.id} className="rounded-lg bg-red-500/15 border border-red-400/35 p-3 text-xs leading-relaxed">
                  {a.attackerClan && (
                    <span className="font-bold text-red-400 mr-1">{a.attackerClan}</span>
                  )}
                  <span className="font-bold text-white">{a.attackerName}</span>{' '}
                  {a.kind === 'bed_destroyed' ? t.raidBed : `${t.raidHouse} (${a.count}).`}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleDismissRaids()}
              className="w-full rounded-lg bg-red-600 hover:bg-red-500 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              {t.understood}
            </button>
          </div>
        </div>
      )}

      {/* Creative Blocks & Lights Catalog Modal */}
      {catalogOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onClick={() => setCatalogOpen(false)}>
          <div className="mc-panel flex max-h-full w-full max-w-2xl flex-col rounded-xl p-4 sm:p-5 text-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between gap-3 pb-3 border-b border-white/15">
              <div>
                <h2 className="font-pixel text-sm sm:text-base text-yellow-300">{t.blocks.toUpperCase()} &amp; {t.lights.toUpperCase()}</h2>
                <p className="text-xs text-white/65 mt-0.5">
                  {t.freeInfinite} — {t.activeSlot}: <span className="text-white font-semibold">{activeSlot + 1} ({activeBlock?.name})</span>
                </p>
              </div>
              <button type="button" onClick={() => setCatalogOpen(false)} className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex shrink-0 flex-wrap gap-2 py-3">
              {([
                ['all', t.all],
                ['blocks', t.houseBlocks],
                ['lights', t.lights],
                ['special', 'Əşyalar'],
              ] as Array<[CatalogTab, string]>).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCatalogTab(id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                    catalogTab === id
                      ? 'bg-yellow-400/20 border-yellow-400 text-yellow-300'
                      : 'bg-white/5 border-white/15 text-white/75 hover:bg-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              className="modal-scroll grid min-h-0 flex-1 grid-cols-3 content-start gap-2 overflow-y-auto pr-1 sm:grid-cols-5"
              {...catalogScroll}
            >
              {filteredCatalog.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handlePickFromCatalog(b.id)}
                  className={`flex flex-col items-center gap-1.5 rounded-lg p-2.5 border cursor-pointer ${
                    b.id === activeBlockId
                      ? 'bg-yellow-400/15 border-yellow-400'
                      : 'bg-white/5 border-white/10 hover:bg-white/12 hover:border-white/30'
                  }`}
                >
                  <img src={atlas.icons[b.id]} alt={b.name} className="h-11 w-11 pixelated pointer-events-none" draggable={false} />
                  <span className="text-[11px] font-medium text-white/90 text-center leading-tight">{b.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Clans Modal */}
      {clanOpen && (
        <ClanModal
          currentClanId={clanId}
          currentClanName={clanName}
          currentPlayerId={identity.playerId}
          isAdmin={isOwner}
          clans={clans}
          requests={clanRequests}
          onlinePlayers={onlinePlayers}
          appliedClanIds={appliedClanIds}
          onClose={() => setClanOpen(false)}
          onCreateClan={handleCreateClan}
          onApplyClan={handleApplyClan}
          onLeaveClan={handleLeaveClan}
          onApproveRequest={handleApproveRequest}
          onRejectRequest={handleRejectRequest}
          onInvitePlayer={handleInvitePlayer}
          onDeleteClan={handleDeleteClan}
          onKickFromClan={handleKickFromClan}
        />
      )}

      {/* Global Live Chat Drawer */}
      {chatOpen && (
        <ChatDrawer
          messages={chatMessages}
          onSend={(text) => socketRef.current?.emit('chat:send', { text })}
          onClose={() => setChatOpen(false)}
        />
      )}

      {/* Live Outfit / Clothing Color Customizer */}
      {outfitOpen && (
        <OutfitModal
          colors={avatarColors}
          playerName={playerName}
          clanName={clanName}
          onChange={setAvatarColors}
          onSaveAndClose={() => void handleSaveOutfit()}
        />
      )}

      {/* Inventory Modal (collected gold, silver, crops and items) */}
      {/* Market Modal (Sell Silver/Gold, Buy Tools/Swords/Armor/Items) */}
      {marketOpen && (
        <MarketModal
          economy={economy}
          onSell={handleSell}
          onBuy={handleBuy}
          onClose={() => setMarketOpen(false)}
        />
      )}

      {inventoryOpen && (
        <InventoryModal economy={economy} onClose={() => setInventoryOpen(false)} />
      )}

      {/* 20-Slot Stackable Chest Modal */}
      {activeChestKey && (
        <ChestModal
          chestKey={activeChestKey}
          slots={chests[activeChestKey] ?? createEmptyChest(chestCapacityForKey(activeChestKey))}
          bag={economy.bag}
          onDeposit={handleDepositChest}
          onWithdraw={handleWithdrawChest}
          onClose={() => setActiveChestKey(null)}
        />
      )}

      {/* Custom 3D Sign / Tabela Editor Modal */}
      {activeSignCoords && (
        <SignModal
          coords={activeSignCoords}
          initial={signs[`${activeSignCoords.wx},${activeSignCoords.wy},${activeSignCoords.wz}`] ?? null}
          onSave={handleSaveSign}
          onClose={() => setActiveSignCoords(null)}
        />
      )}

      {/* Settings & Customizable Controls Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onClick={() => setSettingsOpen(false)}>
          <div
            className="mc-panel modal-scroll w-full max-w-sm rounded-xl p-5 space-y-4 text-white max-h-full overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              const touch = e.changedTouches[0];
              if (touch) modalTouchRef.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
            }}
            onTouchMove={(e) => {
              const st = modalTouchRef.current;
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
              modalTouchRef.current = null;
            }}
          >
            <div className="flex items-center justify-between border-b border-white/15 pb-3">
              <h2 className="font-pixel text-sm text-yellow-300">{t.settings.toUpperCase()}</h2>
              <button type="button" onClick={() => setSettingsOpen(false)} className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Language Selector */}
            <div className="space-y-1.5">
              <span className="text-xs text-white/75 font-medium flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-sky-300" /> {t.language}
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {LANG_OPTIONS.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleChangeLang(code)}
                    className={`rounded-lg py-1.5 text-xs font-bold border cursor-pointer ${
                      lang === code
                        ? 'bg-yellow-400/20 border-yellow-400 text-yellow-300'
                        : 'bg-white/5 border-white/15 text-white/75 hover:bg-white/10'
                    }`}
                  >
                    {LANG_LABELS[code]}
                  </button>
                ))}
              </div>
            </div>

            {/* Player Name (auto from Telegram, editable in browser) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-white/75">{t.playerName}</span>
                <span className="font-mono-hud text-[10px] text-white/45">ID: {identity.playerId}</span>
              </div>
              {identity.fromTelegram ? (
                <div className="rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-xs text-emerald-300 font-semibold">
                  Telegram: {playerName}
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={24}
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="flex-1 rounded-lg bg-black/40 border border-white/20 px-2.5 py-1.5 text-xs text-white outline-none focus:border-yellow-400"
                  />
                  <button type="button" onClick={() => void handleSaveName()} className="mc-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-yellow-300 cursor-pointer">
                    {t.save}
                  </button>
                </div>
              )}
            </div>

            {/* Link this browser to the Telegram account so PC, phone and web share the same game */}
            {!identity.fromTelegram && (
              <div className="space-y-1.5">
                <span className="text-xs text-white/75 font-medium">Telegram ID-ni bağla</span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={16}
                    value={tgIdDraft}
                    onChange={(e) => setTgIdDraft(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="Telegram ID (rəqəmlər)"
                    className="flex-1 rounded-lg bg-black/40 border border-white/20 px-2.5 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!saveManualTelegramId(tgIdDraft)) {
                        showToast('Düzgün Telegram ID yazın');
                        return;
                      }
                      showToast('Telegram hesabı bağlandı! Yenilənir...');
                      window.setTimeout(() => window.location.reload(), 500);
                    }}
                    className="rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Bağla
                  </button>
                </div>
                <p className="text-[10px] text-white/45 leading-snug">
                  Telegram ID-ni yazsan, PC və mobil eyni hesabla eyni dünyaya girər.
                </p>
              </div>
            )}

            {/* Control Mode: Joystick vs Buttons */}
            <div className="space-y-1.5">
              <span className="text-xs text-white/75 font-medium">{t.controlMode}</span>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['joystick', t.joystick],
                  ['buttons', t.buttons],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updatePrefs({ controlMode: mode })}
                    className={`rounded-lg py-2 text-xs font-semibold border cursor-pointer ${
                      hudPrefs.controlMode === mode
                        ? 'bg-yellow-400/20 border-yellow-400 text-yellow-300'
                        : 'bg-white/5 border-white/15 text-white/75'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Sensitivity */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-white/75">{t.sensitivity}</span>
                <span className="font-mono-hud text-yellow-300">{hudPrefs.sensitivity.toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.2}
                step={0.1}
                value={hudPrefs.sensitivity}
                onChange={(e) => updatePrefs({ sensitivity: Number(e.target.value) })}
                className="mc-range w-full"
              />
            </div>

            {/* Button & Joystick Size */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-white/75">{t.buttonSize}</span>
                <span className="font-mono-hud text-yellow-300">{Math.round(hudPrefs.buttonScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.5}
                step={0.05}
                value={hudPrefs.buttonScale}
                onChange={(e) => updatePrefs({ buttonScale: Number(e.target.value) })}
                className="mc-range w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-white/75">{t.joystickSize}</span>
                <span className="font-mono-hud text-yellow-300">{Math.round(hudPrefs.padScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.45}
                step={0.05}
                value={hudPrefs.padScale}
                onChange={(e) => updatePrefs({ padScale: Number(e.target.value) })}
                className="mc-range w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-white/75">{t.opacity}</span>
                <span className="font-mono-hud text-yellow-300">{Math.round(hudPrefs.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={1}
                step={0.05}
                value={hudPrefs.opacity}
                onChange={(e) => updatePrefs({ opacity: Number(e.target.value) })}
                className="mc-range w-full"
              />
            </div>

            {/* Current Gear Summary */}
            <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
              <div className="rounded-lg bg-white/5 border border-white/10 px-2 py-1.5">
                <div className="text-white/50">Kazma</div>
                <div className="font-semibold text-white truncate">{pickaxeName(economy.pickaxeTier)}</div>
              </div>
              <div className="rounded-lg bg-white/5 border border-white/10 px-2 py-1.5">
                <div className="text-white/50">Silah</div>
                <div className="font-semibold text-white truncate">{swordName(economy.swordTier)}</div>
              </div>
              <div className="rounded-lg bg-white/5 border border-white/10 px-2 py-1.5">
                <div className="text-white/50">Zireh</div>
                <div className="font-semibold text-sky-300 truncate">Lv.{economy.armorTier}</div>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <div className="grid grid-cols-2 gap-2 sm:hidden">
                <button
                  type="button"
                  onClick={() => openModalExclusive('outfit')}
                  className="mc-btn flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Palette className="h-3.5 w-3.5 text-amber-300" /> {t.outfit}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleToggleThirdPerson();
                    setSettingsOpen(false);
                  }}
                  className="mc-btn flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <UserIcon className="h-3.5 w-3.5 text-sky-300" /> {stats.thirdPerson ? '1P' : '3P'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setEditingHud(true);
                }}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-yellow-400/90 hover:bg-yellow-300 py-2 text-xs font-bold text-black cursor-pointer"
              >
                <Move className="h-4 w-4" /> {t.editHud}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  startBedReturn();
                }}
                className="mc-btn flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <Home className="h-4 w-4 text-sky-300" />
                {homeBed.hasBed ? t.returnBed : t.returnHome}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner Admin Panel (strictly Telegram ID 976640409) */}
      {isOwner && ownerOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setOwnerOpen(false)}
        >
          <div
            className="mc-panel flex max-h-full w-full max-w-md flex-col rounded-xl border border-amber-400/50 p-4 sm:p-5 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/15 pb-2.5">
              <div className="flex items-center gap-2 text-amber-300">
                <Crown className="h-5 w-5" />
                <h2 className="font-pixel text-sm">SAHİB PANELİ</h2>
              </div>
              <button
                type="button"
                onClick={() => setOwnerOpen(false)}
                className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="modal-scroll mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1" {...ownerScroll}>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !ownerGod;
                  setOwnerGod(next);
                  socketRef.current?.emit('owner:god_mode', { enabled: next });
                  if (next) {
                    hpRef.current = 100;
                    setHp(100);
                  }
                  showToast(next ? 'Ölümsüzlük: AÇIQ' : 'Ölümsüzlük: BAĞLI');
                }}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ${
                  ownerGod
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/15 bg-white/5 text-white/80'
                }`}
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4" /> Ölümsüzlük (God Mode)
                </span>
                <span>{ownerGod ? 'AÇIQ' : 'BAĞLI'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !ownerOneHit;
                  setOwnerOneHit(next);
                  engineRef.current?.setOwnerOneHit(next);
                  showToast(next ? '1 zərbə ilə qırma: AÇIQ' : '1 zərbə ilə qırma: BAĞLI');
                }}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ${
                  ownerOneHit
                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                    : 'border-white/15 bg-white/5 text-white/80'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Zap className="h-4 w-4" /> Hər şeyi 1 zərbə ilə qır
                </span>
                <span>{ownerOneHit ? 'AÇIQ' : 'BAĞLI'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !ownerFly;
                  setOwnerFly(next);
                  engineRef.current?.setOwnerFly(next);
                  showToast(next ? 'Uçuş: AÇIQ (Space / Shift)' : 'Uçuş: BAĞLI');
                }}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ${
                  ownerFly
                    ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                    : 'border-white/15 bg-white/5 text-white/80'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Feather className="h-4 w-4" /> Uçuş rejimi (Fly)
                </span>
                <span>{ownerFly ? 'AÇIQ' : 'BAĞLI'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  hpRef.current = 100;
                  setHp(100);
                  socketRef.current?.emit('player:heal', { amount: 20 });
                  showToast('Canınız 100 oldu!');
                }}
                className="mc-btn rounded-lg py-2 text-xs font-semibold text-emerald-300 cursor-pointer"
              >
                Özümü sağalt
              </button>
              <button
                type="button"
                onClick={() => {
                  socketRef.current?.emit('owner:heal_all');
                  showToast('Hamı sağaldıldı!');
                }}
                className="mc-btn rounded-lg py-2 text-xs font-semibold text-sky-300 cursor-pointer"
              >
                Hamını sağalt
              </button>
              <button
                type="button"
                onClick={() => {
                  setEconomy((prev) => {
                    const next: PlayerEconomy = {
                      ...prev,
                      coins: Math.max(prev.coins, 999999),
                      pickaxeTier: 3,
                      swordTier: 3,
                      armorTier: 3,
                    };
                    saveEconomy(next);
                    return next;
                  });
                  socketRef.current?.emit('player:armor', { tier: 3 });
                  showToast('999,999 qızıl + Almaz set verildi!');
                }}
                className="col-span-2 rounded-lg bg-amber-500/90 hover:bg-amber-400 py-2 text-xs font-bold text-slate-950 cursor-pointer"
              >
                999,999 qızıl + Almaz Kazma / Qılınc / Zireh
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-white/75">
                Onlayn oyunçular ({onlinePlayers.length})
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                {onlinePlayers.length === 0 ? (
                  <p className="text-[11px] text-white/50 py-2 text-center">Başqa onlayn oyunçu yoxdur.</p>
                ) : (
                  onlinePlayers.map((p) => (
                    <div
                      key={p.socketId}
                      className="flex items-center justify-between gap-2 rounded-lg bg-black/35 border border-white/10 px-2.5 py-1.5"
                    >
                      <span className="text-xs text-white truncate">
                        {p.clanName && <span className="text-red-400 font-semibold mr-1">{p.clanName}</span>}
                        {p.name}
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const pos = engineRef.current?.getRemotePlayerPosition(p.socketId);
                            if (pos) {
                              engineRef.current?.teleportTo(pos.x + 1.5, pos.y + 0.5, pos.z + 1.5);
                              setOwnerOpen(false);
                              showToast(`${p.name} yanına getdin!`);
                            } else {
                              showToast('Oyunçunun yeri hələ alınmayıb.');
                            }
                          }}
                          className="rounded-md bg-sky-600 hover:bg-sky-500 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                        >
                          TP
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            socketRef.current?.emit('owner:kick', { targetSocketId: p.socketId });
                            showToast(`${p.name} oyundan çıxarıldı.`);
                          }}
                          className="rounded-md bg-red-600 hover:bg-red-500 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                        >
                          Kick
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            socketRef.current?.emit('owner:ban', {
                              targetPlayerId: p.playerId,
                              targetName: p.name,
                              durationMs: 60 * 60_000,
                            });
                            showToast(`${p.name} 1 saat qadağan edildi.`);
                          }}
                          className="rounded-md bg-orange-600 hover:bg-orange-500 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                        >
                          Ban 1 saat
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            socketRef.current?.emit('owner:ban', {
                              targetPlayerId: p.playerId,
                              targetName: p.name,
                              durationMs: 24 * 60 * 60_000,
                            });
                            showToast(`${p.name} 1 gün qadağan edildi.`);
                          }}
                          className="rounded-md bg-red-800 hover:bg-red-700 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                        >
                          Ban 1 gün
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Banned players list with unban */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-white/75">
                Qadağan edilənlər ({ownerBans.filter((b) => b.until > banNow).length})
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                {ownerBans.filter((b) => b.until > banNow).length === 0 ? (
                  <p className="text-[11px] text-white/50 py-2 text-center">Qadağan edilən oyunçu yoxdur.</p>
                ) : (
                  ownerBans
                    .filter((b) => b.until > banNow)
                    .map((b) => (
                      <div
                        key={b.playerId}
                        className="flex items-center justify-between gap-2 rounded-lg bg-black/35 border border-white/10 px-2.5 py-1.5"
                      >
                        <span className="min-w-0">
                          <span className="block text-xs text-white truncate">{b.name}</span>
                          <span className="block text-[10px] text-red-300 font-mono-hud">
                            {formatBanTime(b.until - banNow)} qaldı
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            socketRef.current?.emit('owner:unban', { targetPlayerId: b.playerId });
                            showToast(`${b.name} azad edildi.`);
                          }}
                          className="rounded-md bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-[10px] font-bold text-white shrink-0 cursor-pointer"
                        >
                          Aç
                        </button>
                      </div>
                    ))
                )}
              </div>
            </div>

            {/* Clans list with delete confirmation */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white/75">Klanlar ({clans.length})</span>
                <button
                  type="button"
                  onClick={() => void loadAllClans().then(setClans).catch(() => {})}
                  className="mc-btn rounded-md px-2 py-1 text-[10px] font-semibold text-white/80 cursor-pointer"
                >
                  Yenilə
                </button>
              </div>
              <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                {clans.length === 0 ? (
                  <p className="text-[11px] text-white/50 py-2 text-center">Klan yoxdur.</p>
                ) : (
                  clans.map((c) => (
                    <div
                      key={c.clanId}
                      className="flex items-center justify-between gap-2 rounded-lg bg-black/35 border border-white/10 px-2.5 py-1.5"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-red-400 truncate">{c.name}</span>
                        <span className="block text-[10px] text-white/55 truncate">
                          {c.memberCount} üzv · {c.ownerName}
                        </span>
                      </span>
                      {ownerClanConfirmId === c.clanId ? (
                        <span className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] text-red-200">Əminsən?</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOwnerClanConfirmId(null);
                              void handleDeleteClan(c);
                            }}
                            className="rounded-md bg-red-600 hover:bg-red-500 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                          >
                            Bəli, sil
                          </button>
                          <button
                            type="button"
                            onClick={() => setOwnerClanConfirmId(null)}
                            className="rounded-md bg-white/10 hover:bg-white/20 px-2 py-1 text-[10px] font-semibold text-white/85 cursor-pointer"
                          >
                            Ləğv
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setOwnerClanConfirmId(c.clanId)}
                          title="Klanı sil"
                          className="flex h-7 w-7 items-center justify-center rounded-md bg-red-700 hover:bg-red-600 text-white shrink-0 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VoxelGame />
    </ErrorBoundary>
  );
}
