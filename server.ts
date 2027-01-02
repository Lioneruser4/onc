import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';
const TG_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const OWNER_PLAYER_ID = 'tg_976640409';
const KEEP_ALIVE_URL = process.env.KEEP_ALIVE_URL || 'https://onc-h4wi.onrender.com/api/health';
// Keep in sync with src/voxel/worldData.ts (192 x 192 chunks = 3072 x 3072 blocks)
const WORLD_MIN = -1536;
const WORLD_MAX = 1535;

interface PlayerState {
  socketId: string;
  playerId: string;
  name: string;
  clanName: string;
  skin: string;
  hp: number;
  deadUntil?: number;
  godMode?: boolean;
  lastHitAt: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  moving: boolean;
  speaking: boolean;
  hasBed: boolean;
  bedX: number;
  bedY: number;
  bedZ: number;
}

interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  clanName: string;
  text: string;
  system?: boolean;
  ts: number;
}

interface BlockDelta {
  wx: number;
  wy: number;
  wz: number;
  blockId: number;
}

function sanitizeText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function verifyTelegramInitData(initData: string): boolean {
  if (!TG_BOT_TOKEN || !initData) return true;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return false;
    params.delete('hash');
    const dataCheck = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(TG_BOT_TOKEN).digest();
    const expected = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : true,
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
    perMessageDeflate: false,
    httpCompression: false,
    pingInterval: 10000,
    pingTimeout: 5000,
  });

  // In-memory authoritative real-time state
  const players = new Map<string, PlayerState & { armorTier: number }>();
  const recentBlocks = new Map<string, number>();
  const signStore = new Map<string, { key: string; wx: number; wy: number; wz: number; text: string; size: string; color: string; bgColor: string; ownerId: string }>();
  const flagStore = new Map<string, { key: string; wx: number; wy: number; wz: number; clanName: string; color: string; ownerId: string; ownerName: string }>();
  // Shared chests: every player can put items in and take items out (gold transfer)
  const chestStore = new Map<string, { key: string; slots: Array<{ itemId: string; qty: number } | null> }>();
  // Live clan requests (only owner can accept) and invites (only owner can send)
  const clanRequests = new Map<string, { playerId: string; playerName: string; clanId: string; clanName: string; ownerId: string }>();
  const clanInvites = new Map<string, { playerId: string; clanId: string; clanName: string; ownerId: string; ownerName: string }>();
  const chatHistory: ChatMessage[] = [];
  // Server bans by playerId: admin can ban for 1 hour or 1 day
  interface BanRecord {
    playerId: string;
    name: string;
    until: number;
    bannedAt: number;
    durationMs: number;
  }
  const bans = new Map<string, BanRecord>();
  const activeBanList = (): BanRecord[] => {
    const now = Date.now();
    const alive: BanRecord[] = [];
    bans.forEach((ban, id) => {
      if (ban.until <= now) bans.delete(id);
      else alive.push(ban);
    });
    return alive;
  };

  const sendToPlayerId = (playerId: string, event: string, payload: unknown): void => {
    if (!playerId) return;
    players.forEach((pl, sid) => {
      if (pl.playerId === playerId) io.to(sid).emit(event, payload);
    });
  };

  // Crops grow in 2 stages (seed -> sprout -> ripe) and sync to everyone
  const CROP_NEXT: Record<number, number> = { 35: 36, 36: 37, 38: 39, 39: 40, 41: 42, 42: 43 };
  const scheduleCropGrowth = (key: string, wx: number, wy: number, wz: number, currentId: number, stage: number): void => {
    // Max 1 hour total growth time (15 min -> sprout, 20 min -> ripe = 35 min total)
    const delayMs = stage === 0 ? 15 * 60_000 : 20 * 60_000;
    setTimeout(() => {
      if (recentBlocks.get(key) !== currentId) return;
      const nextId = CROP_NEXT[currentId];
      if (!nextId) return;
      recentBlocks.set(key, nextId);
      io.emit('block:changed', { wx, wy, wz, blockId: nextId });
      if (CROP_NEXT[nextId]) scheduleCropGrowth(key, wx, wy, wz, nextId, stage + 1);
    }, delayMs);
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, online: players.size, uptime: Math.round(process.uptime()) });
  });

  io.on('connection', (socket) => {
    socket.join('world');
    socket.on(
      'player:join',
      (payload: {
        playerId?: string;
        name?: string;
        clanName?: string;
        skin?: string;
        initData?: string;
        x?: number;
        y?: number;
        z?: number;
        hasBed?: boolean;
        bedX?: number;
        bedY?: number;
        bedZ?: number;
      }) => {
        if (TG_BOT_TOKEN && payload?.initData && !verifyTelegramInitData(payload.initData)) {
          socket.emit('auth:error', 'Telegram doğrulaması alınmadı.');
          return;
        }
        const playerId = sanitizeText(payload?.playerId, 48) || socket.id;
        const name = sanitizeText(payload?.name, 28) || 'Oyunçu';
        const clanName = sanitizeText(payload?.clanName, 20);
        const skin = sanitizeText(payload?.skin, 42);

        // Block banned players from the server until their ban ends
        const activeBan = bans.get(playerId);
        if (activeBan) {
          if (activeBan.until > Date.now()) {
            socket.emit('ban:blocked', {
              playerId: activeBan.playerId,
              name: activeBan.name,
              until: activeBan.until,
              remainingMs: activeBan.until - Date.now(),
            });
            return;
          }
          bans.delete(playerId);
        }

        let spawnX = Number.isFinite(payload?.x) ? Number(payload.x) : 0.5;
        let spawnZ = Number.isFinite(payload?.z) ? Number(payload.z) : 6.5;

        let spawnAnchor: { x: number; y: number; z: number; onMountain: boolean } | null = null;
        if (!payload?.hasBed && players.size > 0) {
          const all = Array.from(players.values()).filter((p) => p.playerId !== playerId);
          const pool = all.length > 0 ? all : Array.from(players.values());
          const anchor = pool[pool.length - 1];
          const onMountain = anchor.y >= 34;
          const angle = Math.random() * Math.PI * 2;
          const dist = 150;
          spawnX = Math.max(WORLD_MIN + 8, Math.min(WORLD_MAX - 8, Math.round(anchor.x + Math.cos(angle) * dist) + 0.5));
          spawnZ = Math.max(WORLD_MIN + 8, Math.min(WORLD_MAX - 8, Math.round(anchor.z + Math.sin(angle) * dist) + 0.5));
          spawnAnchor = { x: anchor.x, y: anchor.y, z: anchor.z, onMountain };
        }

        const state: PlayerState & { armorTier: number } = {
          socketId: socket.id,
          playerId,
          name,
          clanName,
          skin,
          hp: 100,
          godMode: playerId === OWNER_PLAYER_ID,
          lastHitAt: 0,
          armorTier: 0,
          x: spawnX,
          y: Number.isFinite(payload?.y) ? Number(payload.y) : 23.05,
          z: spawnZ,
          yaw: 0,
          pitch: 0,
          moving: false,
          speaking: false,
          hasBed: Boolean(payload?.hasBed),
          bedX: Number.isFinite(payload?.bedX) ? Math.round(Number(payload.bedX)) : 0,
          bedY: Number.isFinite(payload?.bedY) ? Math.round(Number(payload.bedY)) : 23,
          bedZ: Number.isFinite(payload?.bedZ) ? Math.round(Number(payload.bedZ)) : 0,
        };

        players.set(socket.id, state);

        if (playerId === OWNER_PLAYER_ID) {
          socket.emit('owner:bans_list', activeBanList());
        }

        const others = Array.from(players.values()).filter((p) => p.socketId !== socket.id);
        const sessionBlocks: BlockDelta[] = [];
        recentBlocks.forEach((blockId, key) => {
          const [wx, wy, wz] = key.split(',').map(Number);
          sessionBlocks.push({ wx, wy, wz, blockId });
        });

        socket.emit('world:snapshot', {
          players: others,
          chat: chatHistory.slice(-30),
          blocks: sessionBlocks.slice(-4000),
          signs: Array.from(signStore.values()),
          flags: Array.from(flagStore.values()),
          chests: Array.from(chestStore.values()),
          onlineCount: players.size,
          spawnXZ: !payload?.hasBed && players.size > 1 ? { x: spawnX, z: spawnZ } : null,
          spawnAnchor,
        });

        socket.broadcast.emit('player:joined', state);

        // Deliver pending clan invite / join requests after reconnect
        const invite = clanInvites.get(playerId);
        if (invite) socket.emit('clan:invited', invite);
        clanRequests.forEach((req) => {
          if (req.ownerId === playerId) socket.emit('clan:request', req);
        });
      },
    );

    socket.on(
      'player:meta',
      (payload: { name?: string; clanName?: string; skin?: string; hasBed?: boolean; bedX?: number; bedY?: number; bedZ?: number }) => {
        const p = players.get(socket.id);
        if (!p) return;
        if (typeof payload?.name === 'string') {
          const clean = sanitizeText(payload.name, 28);
          if (clean) p.name = clean;
        }
        if (typeof payload?.clanName === 'string') {
          p.clanName = sanitizeText(payload.clanName, 20);
        }
        if (typeof payload?.skin === 'string') {
          p.skin = sanitizeText(payload.skin, 42);
        }
        if (typeof payload?.hasBed === 'boolean') {
          p.hasBed = payload.hasBed;
          if (Number.isFinite(payload.bedX)) p.bedX = Math.round(Number(payload.bedX));
          if (Number.isFinite(payload.bedY)) p.bedY = Math.round(Number(payload.bedY));
          if (Number.isFinite(payload.bedZ)) p.bedZ = Math.round(Number(payload.bedZ));
        }
        socket.broadcast.emit('player:updated', p);
      },
    );

    socket.on(
      'player:move',
      (payload: { x: number; y: number; z: number; yaw: number; pitch: number; moving: boolean; speaking?: boolean }) => {
        const p = players.get(socket.id);
        if (!p) return;
        if (!Number.isFinite(payload?.x) || !Number.isFinite(payload?.y) || !Number.isFinite(payload?.z)) return;
        p.x = Math.max(WORLD_MIN + 2, Math.min(WORLD_MAX - 2, payload.x));
        p.y = Math.max(0, Math.min(96, payload.y));
        p.z = Math.max(WORLD_MIN + 2, Math.min(WORLD_MAX - 2, payload.z));
        p.yaw = Number.isFinite(payload.yaw) ? payload.yaw : 0;
        p.pitch = Number.isFinite(payload.pitch) ? payload.pitch : 0;
        p.moving = Boolean(payload.moving);
        if (typeof payload.speaking === 'boolean') p.speaking = payload.speaking;

        // Round coordinates to reduce packet size on mobile networks
        const movePayload = {
          socketId: socket.id,
          playerId: p.playerId,
          name: p.name,
          clanName: p.clanName,
          skin: p.skin,
          x: Math.round(p.x * 100) / 100,
          y: Math.round(p.y * 100) / 100,
          z: Math.round(p.z * 100) / 100,
          yaw: Math.round(p.yaw * 1000) / 1000,
          pitch: Math.round(p.pitch * 1000) / 1000,
          moving: p.moving,
          speaking: p.speaking,
        };
        if (p.moving) {
          socket.broadcast.volatile.emit('player:moved', movePayload);
        } else {
          socket.broadcast.emit('player:moved', movePayload);
        }
      },
    );

    socket.on('player:armor', (payload: { tier?: number }) => {
      const p = players.get(socket.id);
      if (!p) return;
      p.armorTier = Math.max(0, Math.min(3, Math.round(Number(payload?.tier || 0))));
    });

    socket.on('player:swing', () => {
      socket.broadcast.emit('player:swung', { socketId: socket.id });
    });

    // Combat: 100 HP, upgraded swords deal higher damage & victim armor reduces damage
    socket.on('player:attack', (payload: { targetSocketId?: string; damage?: number }) => {
      const attacker = players.get(socket.id);
      const targetId = sanitizeText(payload?.targetSocketId, 64);
      const victim = players.get(targetId);
      if (!attacker || !victim || victim.socketId === attacker.socketId) return;
      // Dead players (waiting in lobby) cannot attack or be attacked
      if (attacker.hp <= 0 || victim.hp <= 0) return;
      if (victim.playerId === OWNER_PLAYER_ID && victim.godMode) return;

      const now = Date.now();
      if (victim.deadUntil && now < victim.deadUntil) return;
      if (now - victim.lastHitAt < 260) return;
      const dist = Math.hypot(victim.x - attacker.x, victim.y - attacker.y, victim.z - attacker.z);
      // Attack reach halved for normal players (was 6.5); the verified owner keeps a longer reach
      const maxAttackDist = attacker.playerId === OWNER_PLAYER_ID ? 11.0 : 1.65;
      if (dist > maxAttackDist) return;

      const baseDmg = Math.max(10, Math.min(48, Math.round(Number(payload?.damage || 10))));
      const armorMult = [1, 0.8, 0.6, 0.4][victim.armorTier] ?? 1;
      const finalDmg = Math.max(4, Math.round(baseDmg * armorMult));

      victim.lastHitAt = now;
      victim.hp = Math.max(0, victim.hp - finalDmg);

      io.to(victim.socketId).emit('player:damaged', {
        hp: victim.hp,
        damage: finalDmg,
        attackerName: attacker.name,
        attackerClan: attacker.clanName,
        dirX: victim.x - attacker.x,
        dirZ: victim.z - attacker.z,
      });

      io.to(attacker.socketId).emit('player:hit_confirm', {
        targetSocketId: victim.socketId,
        targetName: victim.name,
        targetHp: victim.hp,
        dirX: victim.x - attacker.x,
        dirZ: victim.z - attacker.z,
      });

      if (victim.hp <= 0) {
        victim.hp = 0;
        victim.deadUntil = now + 2000;
        io.emit('player:killed', {
          socketId: victim.socketId,
          playerId: victim.playerId,
          victimName: victim.name,
          killerName: attacker.name,
        });
        const aTag = attacker.clanName ? `${attacker.clanName} ` : '';
        const vTag = victim.clanName ? `${victim.clanName} ` : '';
        const msg: ChatMessage = {
          id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
          senderId: 'system',
          senderName: 'Sistem',
          clanName: '',
          text: `${vTag}${victim.name}, ${aTag}${attacker.name} tərəfindən öldürüldü`,
          system: true,
          ts: now,
        };
        chatHistory.push(msg);
        if (chatHistory.length > 50) chatHistory.shift();
        io.emit('chat:msg', msg);

      }
    });

    // Re-enter the world after death: full HP at the spawn sent by the client (bed or 150m away)
    socket.on('player:respawn', (payload: { x?: number; y?: number; z?: number }) => {
      const p = players.get(socket.id);
      if (!p) return;
      p.hp = 100;
      p.deadUntil = 0;
      if (Number.isFinite(payload?.x) && Number.isFinite(payload?.y) && Number.isFinite(payload?.z)) {
        p.x = Math.max(WORLD_MIN + 2, Math.min(WORLD_MAX - 2, Number(payload.x)));
        p.y = Math.max(0, Math.min(96, Number(payload.y)));
        p.z = Math.max(WORLD_MIN + 2, Math.min(WORLD_MAX - 2, Number(payload.z)));
      }
      socket.broadcast.emit('player:updated', p);
    });

    socket.on('player:heal', (payload: { amount?: number }) => {
      const p = players.get(socket.id);
      if (!p || p.hp <= 0) return;
      const amt = Math.min(20, Math.max(0, Math.round(Number(payload?.amount || 0))));
      p.hp = Math.min(100, p.hp + amt);
    });

    // Owner-only administrative actions (strictly verified by Telegram playerId)
    socket.on('owner:clan_kick', (payload: { targetPlayerId?: string }) => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      const targetPlayerId = sanitizeText(payload?.targetPlayerId, 48);
      if (!targetPlayerId || targetPlayerId === OWNER_PLAYER_ID) return;
      players.forEach((pl, sid) => {
        if (pl.playerId === targetPlayerId && pl.clanName) {
          pl.clanName = '';
          io.to(sid).emit('clan:kicked', { reason: 'Admin səni klandan çıxardı.' });
          io.emit('player:updated', pl);
        }
      });
    });

    socket.on('owner:god_mode', (payload: { enabled?: boolean }) => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      p.godMode = Boolean(payload?.enabled);
      if (p.godMode) p.hp = 100;
    });

    socket.on('owner:heal_all', () => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      players.forEach((pl, sid) => {
        pl.hp = 100;
        io.to(sid).emit('player:healed', { hp: 100 });
      });
    });

    socket.on('owner:kick', (payload: { targetSocketId?: string }) => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      const targetId = sanitizeText(payload?.targetSocketId, 64);
      if (!targetId || targetId === socket.id) return;
      const targetSocket = io.sockets.sockets.get(targetId);
      if (targetSocket) {
        targetSocket.emit('owner:kicked', { reason: 'Oyun sahibi tərəfindən çıxarıldınız.' });
        targetSocket.disconnect(true);
      }
    });

    // Owner-only: ban a player from the server (hourly / daily) and kick them now
    socket.on('owner:ban', (payload: { targetPlayerId?: string; targetName?: string; durationMs?: number }) => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      const targetPlayerId = sanitizeText(payload?.targetPlayerId, 48);
      if (!targetPlayerId || targetPlayerId === OWNER_PLAYER_ID) return;
      const rawDuration = Math.round(Number(payload?.durationMs) || 0);
      const durationMs = Math.max(60_000, Math.min(30 * 24 * 60 * 60_000, rawDuration || 60 * 60_000));
      const targetName = sanitizeText(payload?.targetName, 28) || targetPlayerId;
      const rec: BanRecord = {
        playerId: targetPlayerId,
        name: targetName,
        until: Date.now() + durationMs,
        bannedAt: Date.now(),
        durationMs,
      };
      bans.set(targetPlayerId, rec);
      const targetSocketIds: string[] = [];
      players.forEach((pl, sid) => {
        if (pl.playerId === targetPlayerId) targetSocketIds.push(sid);
      });
      for (const sid of targetSocketIds) {
        const ts = io.sockets.sockets.get(sid);
        if (!ts) continue;
        ts.emit('owner:banned', {
          until: rec.until,
          durationMs,
          reason: 'Oyun sahibi səni serverdən qadağan etdi.',
        });
        ts.disconnect(true);
      }
      sendToPlayerId(OWNER_PLAYER_ID, 'owner:bans_list', activeBanList());
    });

    socket.on('owner:unban', (payload: { targetPlayerId?: string }) => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      const targetPlayerId = sanitizeText(payload?.targetPlayerId, 48);
      if (!targetPlayerId) return;
      bans.delete(targetPlayerId);
      sendToPlayerId(OWNER_PLAYER_ID, 'owner:bans_list', activeBanList());
    });

    socket.on('owner:bans_get', () => {
      const p = players.get(socket.id);
      if (!p || p.playerId !== OWNER_PLAYER_ID) return;
      socket.emit('owner:bans_list', activeBanList());
    });

    // Fruit respawn after 5-10 minutes
    socket.on('fruit:picked', (payload: { wx: number; wy: number; wz: number }) => {
      const wx = Math.floor(Number(payload?.wx));
      const wy = Math.floor(Number(payload?.wy));
      const wz = Math.floor(Number(payload?.wz));
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
      const delayMs = (180 + Math.floor(Math.random() * 180)) * 1000; // Fruits regrow every 3..6 min
      setTimeout(() => {
        const rx = wx + Math.floor((Math.random() - 0.5) * 4);
        const rz = wz + Math.floor((Math.random() - 0.5) * 4);
        const tx = Math.max(WORLD_MIN + 4, Math.min(WORLD_MAX - 4, rx));
        const tz = Math.max(WORLD_MIN + 4, Math.min(WORLD_MAX - 4, rz));
        recentBlocks.set(`${tx},${wy},${tz}`, 27); // BLOCK_ID.FRUIT
        io.emit('block:changed', { wx: tx, wy, wz: tz, blockId: 27 });
      }, delayMs);
    });

    socket.on('block:set', (payload: { wx: number; wy: number; wz: number; blockId: number }) => {
      const wx = Math.floor(Number(payload?.wx));
      const wy = Math.floor(Number(payload?.wy));
      const wz = Math.floor(Number(payload?.wz));
      const blockId = Math.floor(Number(payload?.blockId));
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
      if (wx < WORLD_MIN || wx > WORLD_MAX || wz < WORLD_MIN || wz > WORLD_MAX || wy < 1 || wy >= 96) return;
      if (blockId < 0 || blockId > 60) return;

      const key = `${wx},${wy},${wz}`;
      if (recentBlocks.size > 12000 && !recentBlocks.has(key)) {
        const firstKey = recentBlocks.keys().next().value;
        if (firstKey) recentBlocks.delete(firstKey);
      }
      recentBlocks.set(key, blockId);
      if (blockId === 35 || blockId === 38 || blockId === 41) {
        scheduleCropGrowth(key, wx, wy, wz, blockId, 0);
      }
      if (blockId === 0) {
        signStore.delete(key);
        flagStore.delete(key);
        chestStore.delete(key);
      }

      const p = players.get(socket.id);
      socket.broadcast.emit('block:changed', {
        wx,
        wy,
        wz,
        blockId,
        byId: p?.playerId ?? socket.id,
        byName: p?.name ?? 'Oyunçu',
        byClan: p?.clanName ?? '',
      });
    });

    // Random ore respawn after 3-6 minutes
    socket.on('ore:mined', (payload: { wx: number; wy: number; wz: number; ore: string }) => {
      const wx = Math.floor(Number(payload?.wx));
      const wy = Math.floor(Number(payload?.wy));
      const wz = Math.floor(Number(payload?.wz));
      const blockId = payload?.ore === 'gold' ? 29 : payload?.ore === 'diamond' ? 48 : 28;
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
      const delayMs = (120 + Math.floor(Math.random() * 180)) * 1000; // Ores regrow every 2..5 min
      setTimeout(() => {
        const rx = wx + Math.floor((Math.random() - 0.5) * 4);
        const rz = wz + Math.floor((Math.random() - 0.5) * 4);
        const tx = Math.max(WORLD_MIN + 4, Math.min(WORLD_MAX - 4, rx));
        const tz = Math.max(WORLD_MIN + 4, Math.min(WORLD_MAX - 4, rz));
        recentBlocks.set(`${tx},${wy},${tz}`, blockId);
        io.emit('block:changed', { wx: tx, wy, wz: tz, blockId });
      }, delayMs);
    });

    socket.on('sign:set', (payload: { key: string; wx: number; wy: number; wz: number; text: string; size: string; color: string; bgColor: string; ownerId: string }) => {
      const key = sanitizeText(payload?.key, 40);
      if (!key) return;
      const rec = {
        key,
        wx: Math.floor(Number(payload.wx)),
        wy: Math.floor(Number(payload.wy)),
        wz: Math.floor(Number(payload.wz)),
        text: sanitizeText(payload.text, 64) || 'Tabela',
        size: payload.size === 'sm' || payload.size === 'lg' ? payload.size : 'md',
        color: sanitizeText(payload.color, 16) || '#facc15',
        bgColor: sanitizeText(payload.bgColor, 16) || '#3b2410',
        ownerId: sanitizeText(payload.ownerId, 48),
      };
      signStore.set(key, rec);
      io.emit('sign:updated', rec);
    });

    socket.on('flag:set', (payload: { key: string; wx: number; wy: number; wz: number; clanName: string; color: string; ownerId: string; ownerName?: string }) => {
      const key = sanitizeText(payload?.key, 40);
      if (!key) return;
      const rec = {
        key,
        wx: Math.floor(Number(payload.wx)),
        wy: Math.floor(Number(payload.wy)),
        wz: Math.floor(Number(payload.wz)),
        clanName: sanitizeText(payload.clanName, 20),
        color: sanitizeText(payload.color, 16) || '#dc2626',
        ownerId: sanitizeText(payload.ownerId, 48),
        ownerName: sanitizeText(payload?.ownerName, 32),
      };
      flagStore.set(key, rec);
      io.emit('flag:updated', rec);
    });

    socket.on('flag:remove', (payload: { key?: string }) => {
      const key = sanitizeText(payload?.key, 40);
      if (!key) return;
      flagStore.delete(key);
      io.emit('flag:removed', { key });
    });

    socket.on('raid:event', (payload: { victimId: string; kind: 'bed_destroyed' | 'house_damaged' }) => {
      const attacker = players.get(socket.id);
      const victimId = sanitizeText(payload?.victimId, 48);
      if (!attacker || !victimId) return;
      const kind = payload?.kind === 'bed_destroyed' ? 'bed_destroyed' : 'house_damaged';

      // Notify victim live if connected
      players.forEach((p, sid) => {
        if (p.playerId === victimId) {
          io.to(sid).emit('raid:alert', {
            attackerId: attacker.playerId,
            attackerName: attacker.name,
            attackerClan: attacker.clanName,
            kind,
            ts: Date.now(),
          });
        }
      });
    });

    // Shared chest sync: any player can deposit or withdraw
    socket.on('chest:update', (payload: { key?: string; slots?: unknown }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const key = sanitizeText(payload?.key, 40);
      if (!key || !Array.isArray(payload?.slots)) return;
      const clean: Array<{ itemId: string; qty: number } | null> = [];
      const slotCount = Math.min(40, (payload.slots as unknown[]).length || 20);
      for (let i = 0; i < slotCount; i++) {
        const raw = (payload.slots as unknown[])[i] as { itemId?: unknown; qty?: unknown } | null | undefined;
        if (raw && typeof raw === 'object' && typeof raw.itemId === 'string') {
          const qty = Math.max(1, Math.min(99, Math.round(Number(raw.qty) || 1)));
          clean.push({ itemId: sanitizeText(raw.itemId, 16), qty });
        } else {
          clean.push(null);
        }
      }
      while (clean.length < 20) clean.push(null);
      const rec = { key, slots: clean };
      chestStore.set(key, rec);
      socket.broadcast.emit('chest:updated', rec);
    });

    // Clan join requests: any player can apply, only the clan owner sees it
    socket.on('clan:apply', (payload: { clanId?: string; clanName?: string; ownerId?: string }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const clanId = sanitizeText(payload?.clanId, 40);
      const clanName = sanitizeText(payload?.clanName, 20);
      const ownerId = sanitizeText(payload?.ownerId, 48);
      if (!clanId || !ownerId) return;
      const req = { playerId: p.playerId, playerName: p.name, clanId, clanName, ownerId };
      clanRequests.set(p.playerId, req);
      sendToPlayerId(ownerId, 'clan:request', req);
      // Admin (owner) sees every join request and can answer it too
      if (ownerId !== OWNER_PLAYER_ID && p.playerId !== OWNER_PLAYER_ID) {
        sendToPlayerId(OWNER_PLAYER_ID, 'clan:request', req);
      }
    });

    // Only the clan owner can invite online players
    socket.on('clan:invite', (payload: { targetPlayerId?: string; clanId?: string; clanName?: string }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const targetPlayerId = sanitizeText(payload?.targetPlayerId, 48);
      const clanId = sanitizeText(payload?.clanId, 40);
      const clanName = sanitizeText(payload?.clanName, 20);
      if (!targetPlayerId || !clanId || targetPlayerId === p.playerId) return;
      const inv = { playerId: targetPlayerId, clanId, clanName, ownerId: p.playerId, ownerName: p.name };
      clanInvites.set(targetPlayerId, inv);
      sendToPlayerId(targetPlayerId, 'clan:invited', inv);
    });

    // Owner answers a join request
    socket.on('clan:request_response', (payload: { targetPlayerId?: string; accepted?: boolean; clanId?: string; clanName?: string }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const targetPlayerId = sanitizeText(payload?.targetPlayerId, 48);
      const req = clanRequests.get(targetPlayerId);
      if (!targetPlayerId || !req || (req.ownerId !== p.playerId && p.playerId !== OWNER_PLAYER_ID)) return;
      clanRequests.delete(targetPlayerId);
      sendToPlayerId(targetPlayerId, 'clan:request_result', {
        accepted: Boolean(payload?.accepted),
        clanId: req.clanId,
        clanName: req.clanName,
      });
    });

    // Invited player answers the clan owner
    socket.on('clan:invite_response', (payload: { ownerId?: string; clanId?: string; accepted?: boolean }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const ownerId = sanitizeText(payload?.ownerId, 48);
      const inv = clanInvites.get(p.playerId);
      if (!inv) return;
      clanInvites.delete(p.playerId);
      if (Boolean(payload?.accepted) && inv.clanId) sendToPlayerId(ownerId || inv.ownerId, 'clan:invite_result', {
        targetPlayerId: p.playerId,
        targetName: p.name,
        accepted: true,
        clanId: inv.clanId,
        clanName: inv.clanName,
      });
    });

    socket.on('chat:send', (payload: { text?: string }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const text = sanitizeText(payload?.text, 220);
      if (!text) return;
      const msg: ChatMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        senderId: p.playerId,
        senderName: p.name,
        clanName: p.clanName,
        text,
        ts: Date.now(),
      };
      chatHistory.push(msg);
      if (chatHistory.length > 50) chatHistory.shift();
      io.emit('chat:msg', msg);
    });

    // WebRTC peer-to-peer signaling for proximity voice chat
    socket.on('voice:signal', (payload: { targetSocketId: string; data: unknown }) => {
      const target = sanitizeText(payload?.targetSocketId, 64);
      if (!target || !players.has(target)) return;
      io.to(target).emit('voice:signal', {
        fromSocketId: socket.id,
        data: payload.data,
      });
    });

    socket.on('disconnect', () => {
      if (players.has(socket.id)) {
        players.delete(socket.id);
        socket.broadcast.emit('player:left', { socketId: socket.id });
      }
    });
  });

  // Periodic full player sync (3s) so missed packets heal without causing jitter
  setInterval(() => {
    if (players.size === 0) return;
    const all = Array.from(players.values());
    all.forEach((p) => {
      const others = all.filter((o) => o.socketId !== p.socketId);
      io.to(p.socketId).emit('player:sync', { players: others, onlineCount: players.size });
    });
  }, 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CraftWorld server listening on http://localhost:${PORT}`);
    // Keep Render server awake forever: self-ping every 50 seconds!
    setInterval(() => {
      fetch(KEEP_ALIVE_URL, { method: 'GET' }).catch(() => {});
    }, 50_000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
