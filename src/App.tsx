import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  AlertTriangle,
  BedDouble,
  Cloud,
  CloudOff,
  Feather,
  Grid2x2,
  Home,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Move,
  RotateCcw,
  Settings,
  Shield,
  Sun,
  Sunset,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { testConnection } from './firebase/config';
import {
  createPermanentClan,
  loadAllClans,
  loadAllPlayerBeds,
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
  updateClanMemberCount,
  type ClanRecord,
  type PlayerProfile,
  type RaidAlertRecord,
} from './firebase/worldStore';
import {
  getPlayerIdentity,
  initTelegramFullscreen,
  requestBrowserFullscreen,
  saveLocalPlayerName,
} from './game/telegram';
import { DEFAULT_HUD_PREFS, loadHudPrefs, saveHudPrefs, type HudPreferences } from './game/hudPrefs';
import { ProximityVoiceManager, type RemoteSpeakerInfo } from './game/voice';
import { getAtlasBundle } from './voxel/atlas';
import { BLOCK_ID, BLOCKS, DEFAULT_HOTBAR, PLACEABLE_BLOCKS, type BlockCategory, type BlockId } from './voxel/blocks';
import { VoxelEngine, type EngineStats, type RemotePlayerPayload, type TimeOfDay } from './voxel/VoxelEngine';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TouchPad } from './components/TouchPad';
import { ClanModal } from './components/ClanModal';
import { ChatDrawer, type ChatMsgItem } from './components/ChatDrawer';

type SaveStatus = 'local' | 'saved' | 'saving' | 'error';
type CatalogTab = 'all' | BlockCategory;

const INITIAL_STATS: EngineStats = {
  fps: 60,
  visibleChunks: 0,
  totalChunks: 0,
  px: 0,
  py: 7,
  pz: 6,
  flying: false,
  thirdPerson: false,
  pointerLocked: false,
  blockCount: 0,
  lookingAtBed: null,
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

  const [playerName, setPlayerName] = useState(identity.name);
  const [clanId, setClanId] = useState('');
  const [clanName, setClanName] = useState('');
  const [homeBed, setHomeBed] = useState<{ hasBed: boolean; x: number; y: number; z: number }>({
    hasBed: false,
    x: 0,
    y: 7,
    z: 0,
  });

  const profileRef = useRef({ name: identity.name, clanId: '', clanName: '' });
  useEffect(() => {
    profileRef.current = { name: playerName, clanId, clanName };
    engineRef.current?.updateLocalIdentity(playerName, clanName);
  }, [playerName, clanId, clanName]);

  const [hotbar, setHotbar] = useState<BlockId[]>(DEFAULT_HOTBAR);
  const [activeSlot, setActiveSlot] = useState(0);
  const [stats, setStats] = useState<EngineStats>(INITIAL_STATS);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('day');
  const [renderDistance, setRenderDistance] = useState(6);
  const [onlineCount, setOnlineCount] = useState(1);

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [clanOpen, setClanOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [editingHud, setEditingHud] = useState(false);

  const [clans, setClans] = useState<ClanRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMsgItem[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [raidAlerts, setRaidAlerts] = useState<RaidAlertRecord[]>([]);
  const [micOn, setMicOn] = useState(false);
  const [hudPrefs, setHudPrefs] = useState<HudPreferences>(() => loadHudPrefs());

  const [bedSavingPct, setBedSavingPct] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTick, setToastTick] = useState(0);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('local');
  const [nameDraft, setNameDraft] = useState(identity.name);

  const activeBlockId = hotbar[activeSlot];
  const activeBlock = BLOCKS[activeBlockId];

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
    const t = window.setTimeout(() => setToast(null), 1900);
    return () => window.clearTimeout(t);
  }, [toast, toastTick]);

  // Telegram auto-fullscreen immediately on mount
  useEffect(() => {
    initTelegramFullscreen();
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

    saveLocalDeltas(engine.exportChunkDeltas());
    setSaveStatus('saving');
    try {
      const chunkMap = new Map<string, Map<number, number>>();
      for (const k of keys) chunkMap.set(k, engine.getChunkDeltaMap(k));
      await saveSharedDirtyChunks(identity.playerId, chunkMap);
      setSaveStatus('saved');
    } catch {
      setSaveStatus('error');
    }
  }, [identity.playerId]);

  const scheduleFastSave = useCallback(
    (dirtyChunkKeys: string[]) => {
      const engine = engineRef.current;
      if (engine) saveLocalDeltas(engine.exportChunkDeltas());
      for (const k of dirtyChunkKeys) dirtyQueueRef.current.add(k);
      setSaveStatus('saving');
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushSave();
      }, 400);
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
          scheduleFastSave(dirtyKeys);
          socketRef.current?.emit('block:set', { wx, wy, wz, blockId: nextId });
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
      },
      { playerId: identity.playerId, name: identity.name, clanName: '' },
    );
    engine.setLookSensitivity(hudPrefs.sensitivity);
    engineRef.current = engine;

    // 1. Instant local backup load
    const localDeltas = loadLocalDeltas();
    if (Object.keys(localDeltas).length > 0) engine.loadDeltas(localDeltas);
    const localProf = loadLocalProfile();
    if (localProf?.clanId) setClanId(localProf.clanId);
    if (localProf?.clanName) setClanName(localProf.clanName);
    if (localProf?.hasBed && typeof localProf.bedX === 'number' && typeof localProf.bedY === 'number' && typeof localProf.bedZ === 'number') {
      setHomeBed({ hasBed: true, x: localProf.bedX, y: localProf.bedY, z: localProf.bedZ });
      engine.spawnSafelyNear(localProf.bedX, localProf.bedY, localProf.bedZ);
    }

    // 2. Connect real Socket.io multiplayer server (Render or local dev)
    const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim() || window.location.origin;
    const socket = io(serverUrl, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 10,
    });
    socketRef.current = socket;
    voice.attachSocket(socket);

    socket.on('connect', () => {
      socket.emit('player:join', {
        playerId: identity.playerId,
        name: profileRef.current.name,
        clanName: profileRef.current.clanName,
        initData: identity.initData,
        ...engine.getPlayerPosition(),
        hasBed: Boolean(localProf?.hasBed),
        bedX: localProf?.bedX ?? 0,
        bedY: localProf?.bedY ?? 7,
        bedZ: localProf?.bedZ ?? 0,
      });
    });

    socket.on(
      'world:snapshot',
      (data: {
        players: RemotePlayerPayload[];
        chat: ChatMsgItem[];
        blocks: Array<{ wx: number; wy: number; wz: number; blockId: number }>;
      }) => {
        setChatMessages(data.chat || []);
        for (const b of data.blocks || []) {
          engine.setRemoteBlock(b.wx, b.wy, b.wz, b.blockId);
        }
        remotePosRef.current.clear();
        for (const p of data.players || []) {
          engine.upsertRemotePlayer(p);
          remotePosRef.current.set(p.socketId, { socketId: p.socketId, x: p.x, y: p.y + 1.5, z: p.z });
        }
        setOnlineCount(1 + (data.players?.length || 0));
      },
    );

    socket.on('player:joined', (p: RemotePlayerPayload) => {
      engine.upsertRemotePlayer(p);
      remotePosRef.current.set(p.socketId, { socketId: p.socketId, x: p.x, y: p.y + 1.5, z: p.z });
      setOnlineCount((c) => c + 1);
      if (voice.isEnabled()) void voice.connectToPeer(p.socketId);
    });

    socket.on('player:updated', (p: RemotePlayerPayload) => {
      engine.upsertRemotePlayer(p);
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
      (m: { socketId: string; x: number; y: number; z: number; yaw: number; pitch: number; moving: boolean; speaking?: boolean }) => {
        engine.moveRemotePlayer(m.socketId, m.x, m.y, m.z, m.yaw, m.pitch, m.moving, m.speaking);
        remotePosRef.current.set(m.socketId, { socketId: m.socketId, x: m.x, y: m.y + 1.5, z: m.z });
      },
    );

    socket.on('player:swung', (data: { socketId: string }) => {
      engine.swingRemotePlayer(data.socketId);
    });

    socket.on('player:left', (data: { socketId: string }) => {
      engine.removeRemotePlayer(data.socketId);
      remotePosRef.current.delete(data.socketId);
      voice.removePeer(data.socketId);
      setOnlineCount((c) => Math.max(1, c - 1));
    });

    socket.on('block:changed', (b: { wx: number; wy: number; wz: number; blockId: number }) => {
      engine.setRemoteBlock(b.wx, b.wy, b.wz, b.blockId);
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

    // Proximity voice spatial attenuation + house wall occlusion loop (6 Hz)
    const audioTimer = window.setInterval(() => {
      if (!voice.isEnabled()) return;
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
      if (!online) return;
      try {
        const [sharedChunks, myProf, clanList, allBeds, unseen] = await Promise.all([
          loadSharedChunks(),
          loadPlayerProfile(identity.playerId),
          loadAllClans(),
          loadAllPlayerBeds(),
          loadUnseenRaids(identity.playerId),
        ]);

        setClans(clanList);
        bedOwnersRef.current = allBeds;

        if (Object.keys(sharedChunks).length > 0) {
          engine.loadDeltas(sharedChunks);
          saveLocalDeltas(sharedChunks);
        }

        if (myProf) {
          setPlayerName(identity.fromTelegram ? identity.name : myProf.name || identity.name);
          setNameDraft(identity.fromTelegram ? identity.name : myProf.name || identity.name);
          setClanId(myProf.clanId);
          setClanName(myProf.clanName);
          if (myProf.hasBed) {
            setHomeBed({ hasBed: true, x: myProf.bedX, y: myProf.bedY, z: myProf.bedZ });
            engine.spawnSafelyNear(myProf.bedX, myProf.bedY, myProf.bedZ);
          }
          socket.emit('player:meta', {
            name: identity.fromTelegram ? identity.name : myProf.name,
            clanName: myProf.clanName,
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
            hasBed: false,
            bedX: 0,
            bedY: 7,
            bedZ: 0,
          });
        }

        if (unseen.length > 0) setRaidAlerts(unseen);
        setSaveStatus('saved');
      } catch {
        setSaveStatus('local');
      }
    })();

    return () => {
      window.clearInterval(audioTimer);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (bedTimerRef.current !== null) window.clearInterval(bedTimerRef.current);
      void flushSave();
      voice.dispose();
      socket.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setSelectedBlock(activeBlockId);
  }, [activeBlockId]);

  useEffect(() => {
    engineRef.current?.setControlsSuspended(catalogOpen || settingsOpen || clanOpen || chatOpen || editingHud);
  }, [catalogOpen, settingsOpen, clanOpen, chatOpen, editingHud]);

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
          hasBed: true,
          bedX: targetBed.x,
          bedY: targetBed.y,
          bedZ: targetBed.z,
        };

        void savePlayerProfile(profile).then(() => {
          showToast('Yataq yadda saxlanıldı! (3 san)');
          socketRef.current?.emit('player:meta', {
            hasBed: true,
            bedX: targetBed.x,
            bedY: targetBed.y,
            bedZ: targetBed.z,
          });
          setSaveStatus('saved');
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
        setEditingHud(false);
        return;
      }
      if (typing) return;

      if (e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        setSettingsOpen(false);
        setClanOpen(false);
        setChatOpen(false);
        setCatalogOpen((v) => !v);
        return;
      }
      if (e.code === 'KeyT' && !e.repeat) {
        e.preventDefault();
        setCatalogOpen(false);
        setSettingsOpen(false);
        setClanOpen(false);
        setChatOpen((v) => !v);
        return;
      }
      if (e.code === 'KeyB' && !e.repeat && stats.lookingAtBed) {
        startBedSave();
        return;
      }
      if (catalogOpen || settingsOpen || clanOpen || chatOpen || editingHud) return;
      if (e.code.startsWith('Digit')) {
        const num = Number(e.code.slice(5));
        if (num >= 1 && num <= 9) {
          const idx = num - 1;
          setActiveSlot(idx);
          const def = BLOCKS[hotbar[idx]];
          if (def) showToast(def.name);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (catalogOpen || settingsOpen || clanOpen || chatOpen || editingHud) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      setActiveSlot((prev) => {
        const next = (prev + dir + 9) % 9;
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
  }, [catalogOpen, settingsOpen, clanOpen, chatOpen, editingHud, hotbar, showToast, stats.lookingAtBed, startBedSave]);

  const handleToggleMic = async () => {
    const voice = voiceRef.current;
    if (!voice) return;
    const isNowActive = await voice.toggleMic();
    setMicOn(isNowActive);
    if (isNowActive) {
      showToast('Mikrofon: Açıq (yaxın səs)');
      remotePosRef.current.forEach((_v, sid) => {
        void voice.connectToPeer(sid);
      });
    } else {
      showToast('Mikrofon: Bağlı');
    }
  };

  const handleCreateClan = async (rawName: string) => {
    const created = await createPermanentClan(rawName, identity.playerId, playerName);
    setClanId(created.clanId);
    setClanName(created.name);
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId: created.clanId,
      clanName: created.name,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { clanName: created.name });
    setClans(await loadAllClans());
    showToast(`Klan yaradıldı: [${created.name.toUpperCase()}]`);
  };

  const handleJoinClan = async (clan: ClanRecord) => {
    if (clanId && clanId !== clan.clanId) {
      await updateClanMemberCount(clanId, -1).catch(() => {});
    }
    await updateClanMemberCount(clan.clanId, 1).catch(() => {});
    setClanId(clan.clanId);
    setClanName(clan.name);
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId: clan.clanId,
      clanName: clan.name,
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { clanName: clan.name });
    setClans(await loadAllClans());
    showToast(`[${clan.name.toUpperCase()}] klanına qoşuldun`);
  };

  const handleLeaveClan = async () => {
    if (!clanId) return;
    await updateClanMemberCount(clanId, -1).catch(() => {});
    setClanId('');
    setClanName('');
    await savePlayerProfile({
      playerId: identity.playerId,
      name: playerName,
      clanId: '',
      clanName: '',
      hasBed: homeBed.hasBed,
      bedX: homeBed.x,
      bedY: homeBed.y,
      bedZ: homeBed.z,
    });
    socketRef.current?.emit('player:meta', { clanName: '' });
    setClans(await loadAllClans());
    showToast('Klandan çıxdın (klan Firebase-də qalır)');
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

  const handleCycleTime = () => {
    const next: TimeOfDay = timeOfDay === 'day' ? 'dusk' : timeOfDay === 'dusk' ? 'night' : 'day';
    setTimeOfDay(next);
    engineRef.current?.applyTimeOfDay(next);
    showToast(next === 'day' ? 'Gündüz' : next === 'dusk' ? 'Axşamüstü' : 'Gecə');
  };

  const handleToggleFly = () => {
    const flying = engineRef.current?.toggleFly() ?? false;
    setStats((s) => ({ ...s, flying }));
    showToast(flying ? 'Uçuş: Açıq' : 'Uçuş: Bağlı');
  };

  const handleToggleThirdPerson = () => {
    const tp = engineRef.current?.toggleThirdPerson() ?? false;
    setStats((s) => ({ ...s, thirdPerson: tp }));
    showToast(tp ? '3-cü Şəxs (Öz xarakterin)' : '1-ci Şəxs');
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
    if (catalogTab === 'all') return PLACEABLE_BLOCKS;
    return PLACEABLE_BLOCKS.filter((b) => b.category === catalogTab);
  }, [catalogTab]);

  const timeIcon =
    timeOfDay === 'day' ? (
      <Sun className="h-4 w-4 text-yellow-300" />
    ) : timeOfDay === 'dusk' ? (
      <Sunset className="h-4 w-4 text-orange-300" />
    ) : (
      <Moon className="h-4 w-4 text-sky-300" />
    );

  const anyModal = catalogOpen || settingsOpen || clanOpen || chatOpen;

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#1a222d]">
      {/* Isolated WebGL canvas mount */}
      <div ref={containerRef} className="absolute inset-0 h-full w-full" />

      {/* Centered crisp Minecraft crosshair */}
      {!anyModal && !editingHud && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
          <div className="relative h-5 w-5 opacity-90">
            <span className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.85)]" />
            <span className="absolute top-1/2 left-0 w-full h-[2px] -translate-y-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.85)]" />
          </div>
        </div>
      )}

      {/* Top-Left Compact Status Strip */}
      <div className="pointer-events-none fixed left-3 top-3 z-20 flex flex-col gap-1.5">
        <div className="mc-panel flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[11px] font-mono-hud text-white/95">
          <span className={stats.fps >= 50 ? 'text-emerald-300 font-semibold' : stats.fps >= 30 ? 'text-yellow-300 font-semibold' : 'text-red-300 font-semibold'}>
            {stats.fps} FPS
          </span>
          <span className="text-white/35">|</span>
          <span title="Görünən sahələr">{stats.visibleChunks}/{stats.totalChunks}</span>
          <span className="text-white/35">|</span>
          <span className="flex items-center gap-1 text-sky-300">
            <Users className="h-3 w-3" /> {onlineCount}
          </span>
        </div>

        <div className="mc-panel flex items-center gap-1.5 self-start rounded-lg px-2.5 py-1 text-[11px] font-medium">
          {saveStatus === 'saved' ? (
            <Cloud className="h-3.5 w-3.5 text-emerald-300" />
          ) : (
            <CloudOff className="h-3.5 w-3.5 text-amber-300" />
          )}
          <span className="text-white/85">
            {saveStatus === 'saving' ? 'Qeyd edilir...' : saveStatus === 'saved' ? 'Firebase: Aktiv' : 'Lokal'}
          </span>
          {clanName && <span className="ml-1 text-red-400 font-bold">[{clanName.toUpperCase()}]</span>}
        </div>
      </div>

      {/* Top-Right Compact Action Icons */}
      <div className="fixed right-3 top-3 z-20 flex flex-wrap justify-end items-center gap-1.5 max-w-[65vw]">
        <button
          type="button"
          onClick={() => {
            setSettingsOpen(false);
            setClanOpen(false);
            setChatOpen(false);
            setCatalogOpen((v) => !v);
          }}
          title="Bloklar və İşıqlar (E)"
          className="mc-btn flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-white cursor-pointer"
        >
          <Grid2x2 className="h-4 w-4 text-yellow-300" />
          <span className="hidden md:inline">Bloklar</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setCatalogOpen(false);
            setSettingsOpen(false);
            setChatOpen(false);
            setClanOpen((v) => !v);
            void loadAllClans().then(setClans).catch(() => {});
          }}
          title="Klanlar"
          className="mc-btn flex h-9 w-9 items-center justify-center rounded-lg text-red-400 cursor-pointer"
        >
          <Shield className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setCatalogOpen(false);
            setSettingsOpen(false);
            setClanOpen(false);
            setChatOpen((v) => !v);
          }}
          title="Çat (T)"
          className="mc-btn relative flex h-9 w-9 items-center justify-center rounded-lg text-sky-300 cursor-pointer"
        >
          <MessageSquare className="h-4 w-4" />
          {unreadChat > 0 && (
            <span className="absolute -right-1 -top-1 rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white leading-tight">
              {unreadChat > 9 ? '9+' : unreadChat}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => void handleToggleMic()}
          title="Yaxın Səs (divar arxasında boğulur)"
          className={`mc-btn flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
            micOn ? 'border-emerald-400 text-emerald-300' : 'text-white/75'
          }`}
        >
          {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </button>

        <button type="button" onClick={handleCycleTime} title="Gündüz / Axşam / Gecə" className="mc-btn flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer">
          {timeIcon}
        </button>

        <button
          type="button"
          onClick={handleToggleThirdPerson}
          title="Öz Xarakterinə Bax (V)"
          className={`mc-btn flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
            stats.thirdPerson ? 'border-yellow-400 text-yellow-300' : 'text-white/80'
          }`}
        >
          <UserIcon className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={handleToggleFly}
          title="Uçuş (F)"
          className={`mc-btn flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
            stats.flying ? 'border-yellow-400 text-yellow-300' : 'text-white/80'
          }`}
        >
          <Feather className="h-4 w-4" />
        </button>

        <button type="button" onClick={requestBrowserFullscreen} title="Tam Ekran" className="mc-btn flex h-9 w-9 items-center justify-center rounded-lg text-white/85 cursor-pointer">
          <Maximize2 className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setCatalogOpen(false);
            setClanOpen(false);
            setChatOpen(false);
            setSettingsOpen((v) => !v);
          }}
          title="Tənzimləmələr &amp; Düymələr"
          className="mc-btn flex h-9 w-9 items-center justify-center rounded-lg text-white/90 cursor-pointer"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>

      {/* HUD Editor Top Banner */}
      {editingHud && (
        <div className="fixed left-1/2 top-16 z-30 -translate-x-1/2 mc-panel rounded-xl px-4 py-2.5 flex items-center gap-3">
          <span className="text-xs font-semibold text-yellow-300 flex items-center gap-1.5">
            <Move className="h-4 w-4" /> Düymələri sürüşdürərək yerini dəyiş
          </span>
          <button
            type="button"
            onClick={() => updatePrefs(DEFAULT_HUD_PREFS)}
            className="mc-btn rounded-lg px-2.5 py-1 text-xs text-white/85 cursor-pointer flex items-center gap-1"
          >
            <RotateCcw className="h-3 w-3" /> Sıfırla
          </button>
          <button
            type="button"
            onClick={() => setEditingHud(false)}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1 text-xs font-bold text-white cursor-pointer"
          >
            Bitir
          </button>
        </div>
      )}

      {/* Bed 3-Second Save Button / Toast above Hotbar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[78px] z-20 flex flex-col items-center gap-2">
        {bedSavingPct !== null && (
          <div className="mc-panel w-56 rounded-xl p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span className="flex items-center gap-1.5">
                <BedDouble className="h-4 w-4 text-red-400" /> Yataq qeyd edilir...
              </span>
              <span className="font-mono-hud text-yellow-300">{bedSavingPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
              <div className="h-full bg-emerald-400 transition-all duration-75" style={{ width: `${bedSavingPct}%` }} />
            </div>
          </div>
        )}

        {stats.lookingAtBed && bedSavingPct === null && !anyModal && !editingHud && (
          <button
            type="button"
            onClick={startBedSave}
            className="pointer-events-auto flex items-center gap-2 rounded-xl border-2 border-red-300/80 bg-red-600/90 hover:bg-red-500 px-4 py-2 text-xs font-bold text-white shadow-xl cursor-pointer"
          >
            <BedDouble className="h-4 w-4" /> Yataqda Save Et (3 san) [B]
          </button>
        )}

        {toast && <div className="mc-panel rounded-md px-3 py-1 text-xs font-semibold text-white">{toast}</div>}
      </div>

      {/* Customizable Mobile Controls (Always active on touch & in Edit mode) */}
      {!anyModal && (
        <div className={editingHud ? 'block' : 'block sm:hidden'}>
          <TouchPad
            prefs={hudPrefs}
            editing={editingHud}
            flying={stats.flying}
            onUpdatePrefs={updatePrefs}
            onMove={(x, z) => engineRef.current?.setMobileMove(x, z)}
            onVertical={(up, down) => engineRef.current?.setMobileVertical(up, down)}
            onBreak={() => engineRef.current?.breakTarget()}
            onPlace={() => engineRef.current?.placeTarget()}
          />
        </div>
      )}

      {/* Classic 9-Slot Hotbar */}
      <div className="fixed inset-x-0 bottom-3 z-20 flex justify-center px-2">
        <div className="flex items-center gap-1 rounded-xl bg-black/60 p-1 border border-white/15">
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
                className={`relative flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-md transition-transform cursor-pointer ${
                  isSelected ? 'mc-slot-active scale-105' : 'mc-slot hover:border-white/40'
                }`}
              >
                <img
                  src={atlas.icons[blockId]}
                  alt={def?.name ?? ''}
                  className="h-8 w-8 sm:h-9 sm:w-9 pixelated pointer-events-none"
                  draggable={false}
                />
                <span className="absolute left-1 top-0.5 text-[9px] font-mono-hud text-white/60">{idx + 1}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Raid / House Destruction Attribution Modal */}
      {raidAlerts.length > 0 && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
          <div className="mc-panel w-full max-w-md rounded-xl border-red-400/60 p-5 space-y-4 text-white">
            <div className="flex items-center gap-2 text-red-400">
              <AlertTriangle className="h-6 w-6" />
              <h2 className="font-pixel text-sm">EV / YATAQ HÜCUMU!</h2>
            </div>
            <div className="space-y-2 max-h-52 overflow-y-auto">
              {raidAlerts.map((a) => (
                <div key={a.id} className="rounded-lg bg-red-500/15 border border-red-400/35 p-3 text-xs leading-relaxed">
                  {a.attackerClan && (
                    <span className="font-bold text-red-400 mr-1">[{a.attackerClan.toUpperCase()}]</span>
                  )}
                  <span className="font-bold text-white">{a.attackerName}</span>{' '}
                  {a.kind === 'bed_destroyed' ? 'yatağını dağıtdı!' : `evinin bloklarına zərər verdi (${a.count}).`}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleDismissRaids()}
              className="w-full rounded-lg bg-red-600 hover:bg-red-500 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              Başa Düşdüm
            </button>
          </div>
        </div>
      )}

      {/* Creative Blocks & Lights Catalog Modal */}
      {catalogOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onClick={() => setCatalogOpen(false)}>
          <div className="mc-panel w-full max-w-2xl rounded-xl p-4 sm:p-5 text-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/15">
              <div>
                <h2 className="font-pixel text-sm sm:text-base text-yellow-300">BLOKLAR &amp; İŞIQLAR</h2>
                <p className="text-xs text-white/65 mt-0.5">
                  Pulsuz və sonsuz — aktiv xana: <span className="text-white font-semibold">{activeSlot + 1} ({activeBlock?.name})</span>
                </p>
              </div>
              <button type="button" onClick={() => setCatalogOpen(false)} className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-2 py-3">
              {([
                ['all', 'Hamısı'],
                ['blocks', 'Ev Blokları & Yataq'],
                ['lights', 'İşıq Əşyaları'],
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

            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-[55vh] overflow-y-auto pr-1">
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
          clans={clans}
          onClose={() => setClanOpen(false)}
          onCreateClan={handleCreateClan}
          onJoinClan={handleJoinClan}
          onLeaveClan={handleLeaveClan}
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

      {/* Settings & Customizable Controls Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onClick={() => setSettingsOpen(false)}>
          <div className="mc-panel w-full max-w-sm rounded-xl p-5 space-y-4 text-white max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/15 pb-3">
              <h2 className="font-pixel text-sm text-yellow-300">TƏNZİMLƏMƏLƏR</h2>
              <button type="button" onClick={() => setSettingsOpen(false)} className="mc-btn flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Player Name (auto from Telegram, editable in browser) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-white/75">Oyunçu Adı</span>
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
                    Yadda saxla
                  </button>
                </div>
              )}
            </div>

            {/* Control Mode: Joystick vs Buttons */}
            <div className="space-y-1.5">
              <span className="text-xs text-white/75 font-medium">Hərəkət Növü</span>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['joystick', 'Joystick'],
                  ['buttons', 'Ox Düymələri'],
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
                <span className="text-white/75">Baxış Həssaslığı</span>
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
                <span className="text-white/75">Düymə Ölçüsü</span>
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
                <span className="text-white/75">Joystick Ölçüsü</span>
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
                <span className="text-white/75">Düymə Şəffaflığı</span>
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

            {/* Render distance */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-white/75">Görünüş Məsafəsi (FPS)</span>
                <span className="font-mono-hud text-yellow-300">{renderDistance} sahə</span>
              </div>
              <input
                type="range"
                min={3}
                max={10}
                step={1}
                value={renderDistance}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setRenderDistance(v);
                  engineRef.current?.setRenderDistance(v);
                }}
                className="mc-range w-full"
              />
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setEditingHud(true);
                }}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-yellow-400/90 hover:bg-yellow-300 py-2 text-xs font-bold text-black cursor-pointer"
              >
                <Move className="h-4 w-4" /> Düymələrin Yerini Dəyiş (HUD Editor)
              </button>

              <button
                type="button"
                onClick={() => {
                  if (homeBed.hasBed) {
                    engineRef.current?.spawnSafelyNear(homeBed.x, homeBed.y, homeBed.z);
                    showToast('Yatağa qayıtdın');
                  } else {
                    engineRef.current?.teleportHome();
                    showToast('Başlanğıca qayıtdın');
                  }
                  setSettingsOpen(false);
                }}
                className="mc-btn flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <Home className="h-4 w-4 text-sky-300" />
                {homeBed.hasBed ? 'Yatağıma Qayıt' : 'Başlanğıca Qayıt'}
              </button>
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
