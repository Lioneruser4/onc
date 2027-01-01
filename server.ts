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
const KEEP_ALIVE_URL = process.env.KEEP_ALIVE_URL || 'https://onc-h4wi.onrender.com/api/health';

interface PlayerState {
  socketId: string;
  playerId: string;
  name: string;
  clanName: string;
  skin: string;
  hp: number;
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
  });

  // In-memory authoritative real-time state
  const players = new Map<string, PlayerState>();
  const recentBlocks = new Map<string, number>(); // "x,y,z" -> blockId (keeps session sync fresh for late joiners)
  const chatHistory: ChatMessage[] = [];

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, online: players.size, uptime: Math.round(process.uptime()) });
  });

  io.on('connection', (socket) => {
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

        let spawnX = Number.isFinite(payload?.x) ? Number(payload.x) : 0.5;
        let spawnZ = Number.isFinite(payload?.z) ? Number(payload.z) : 6.5;

        // If new player has no saved bed and others are online, spawn 50-100m from nearest active player
        if (!payload?.hasBed && players.size > 0) {
          const anchor = Array.from(players.values())[0];
          const angle = Math.random() * Math.PI * 2;
          const dist = 50 + Math.random() * 50; // strictly 50..100m
          spawnX = Math.max(-114, Math.min(114, Math.round(anchor.x + Math.cos(angle) * dist) + 0.5));
          spawnZ = Math.max(-114, Math.min(114, Math.round(anchor.z + Math.sin(angle) * dist) + 0.5));
        }

        const state: PlayerState = {
          socketId: socket.id,
          playerId,
          name,
          clanName,
          skin,
          hp: 100,
          lastHitAt: 0,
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

        // Send snapshot of nearby players (1000-player ready!), recent chat, and session block deltas
        const others = Array.from(players.values()).filter((p) => {
          if (p.socketId === socket.id) return false;
          const dx = p.x - state.x;
          const dz = p.z - state.z;
          return dx * dx + dz * dz <= 72 * 72;
        });
        const sessionBlocks: BlockDelta[] = [];
        recentBlocks.forEach((blockId, key) => {
          const [wx, wy, wz] = key.split(',').map(Number);
          sessionBlocks.push({ wx, wy, wz, blockId });
        });

        socket.emit('world:snapshot', {
          players: others,
          chat: chatHistory.slice(-30),
          blocks: sessionBlocks.slice(-4000),
          onlineCount: players.size,
          spawnXZ: !payload?.hasBed && players.size > 1 ? { x: spawnX, z: spawnZ } : null,
        });

        socket.broadcast.emit('player:joined', state);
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
        p.x = Math.max(-130, Math.min(130, payload.x));
        p.y = Math.max(0, Math.min(96, payload.y));
        p.z = Math.max(-130, Math.min(130, payload.z));
        p.yaw = Number.isFinite(payload.yaw) ? payload.yaw : 0;
        p.pitch = Number.isFinite(payload.pitch) ? payload.pitch : 0;
        p.moving = Boolean(payload.moving);
        if (typeof payload.speaking === 'boolean') p.speaking = payload.speaking;

        // Spatial interest management: only send moves to players within 64 blocks (scales to 1000+ players!)
        const movePayload = {
          socketId: socket.id,
          x: p.x,
          y: p.y,
          z: p.z,
          yaw: p.yaw,
          pitch: p.pitch,
          moving: p.moving,
          speaking: p.speaking,
        };
        players.forEach((other, sid) => {
          if (sid === socket.id) return;
          const dx = other.x - p.x;
          const dz = other.z - p.z;
          if (dx * dx + dz * dz <= 64 * 64) {
            io.to(sid).emit('player:moved', movePayload);
          }
        });
      },
    );

    socket.on('player:swing', () => {
      socket.broadcast.emit('player:swung', { socketId: socket.id });
    });

    // Combat: 100 HP, 10 axe hits to kill (10 damage per hit)
    socket.on('player:attack', (payload: { targetSocketId?: string }) => {
      const attacker = players.get(socket.id);
      const targetId = sanitizeText(payload?.targetSocketId, 64);
      const victim = players.get(targetId);
      if (!attacker || !victim || victim.socketId === attacker.socketId) return;

      const now = Date.now();
      if (now - victim.lastHitAt < 320) return; // Anti-spam hit cooldown
      const dist = Math.hypot(victim.x - attacker.x, victim.y - attacker.y, victim.z - attacker.z);
      if (dist > 6.5) return;

      victim.lastHitAt = now;
      victim.hp = Math.max(0, victim.hp - 10);

      io.to(victim.socketId).emit('player:damaged', {
        hp: victim.hp,
        attackerName: attacker.name,
        attackerClan: attacker.clanName,
        dirX: victim.x - attacker.x,
        dirZ: victim.z - attacker.z,
      });

      io.to(attacker.socketId).emit('player:hit_confirm', {
        targetName: victim.name,
        targetHp: victim.hp,
      });

      if (victim.hp <= 0) {
        victim.hp = 100;
        const aTag = attacker.clanName ? `[${attacker.clanName}] ` : '';
        const vTag = victim.clanName ? `[${victim.clanName}] ` : '';
        const msg: ChatMessage = {
          id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
          senderId: 'system',
          senderName: 'Sistem',
          clanName: '',
          text: `${aTag}${attacker.name} → ${vTag}${victim.name} (KO!)`,
          system: true,
          ts: now,
        };
        chatHistory.push(msg);
        if (chatHistory.length > 50) chatHistory.shift();
        io.emit('chat:msg', msg);
      }
    });

    socket.on('player:heal', (payload: { amount?: number }) => {
      const p = players.get(socket.id);
      if (!p) return;
      const amt = Math.min(20, Math.max(0, Math.round(Number(payload?.amount || 0))));
      p.hp = Math.min(100, p.hp + amt);
    });

    // Fruit respawn after 5-10 minutes
    socket.on('fruit:picked', (payload: { wx: number; wy: number; wz: number }) => {
      const wx = Math.floor(Number(payload?.wx));
      const wy = Math.floor(Number(payload?.wy));
      const wz = Math.floor(Number(payload?.wz));
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
      const delayMs = (300 + Math.floor(Math.random() * 300)) * 1000; // 5..10 min
      setTimeout(() => {
        const key = `${wx},${wy},${wz}`;
        recentBlocks.set(key, 27); // BLOCK_ID.FRUIT
        io.emit('block:changed', { wx, wy, wz, blockId: 27 });
      }, delayMs);
    });

    socket.on('block:set', (payload: { wx: number; wy: number; wz: number; blockId: number }) => {
      const wx = Math.floor(Number(payload?.wx));
      const wy = Math.floor(Number(payload?.wy));
      const wz = Math.floor(Number(payload?.wz));
      const blockId = Math.floor(Number(payload?.blockId));
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
      if (wx < -128 || wx > 127 || wz < -128 || wz > 127 || wy < 1 || wy >= 80) return;
      if (blockId < 0 || blockId > 30) return;

      const key = `${wx},${wy},${wz}`;
      if (recentBlocks.size > 12000 && !recentBlocks.has(key)) {
        const firstKey = recentBlocks.keys().next().value;
        if (firstKey) recentBlocks.delete(firstKey);
      }
      recentBlocks.set(key, blockId);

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

      if (kind === 'bed_destroyed') {
        const tag = attacker.clanName ? `[${attacker.clanName}] ` : '';
        const msg: ChatMessage = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          senderId: 'system',
          senderName: 'Sistem',
          clanName: '',
          text: `${tag}${attacker.name} bir oyunçunun yatağını dağıtdı!`,
          system: true,
          ts: Date.now(),
        };
        chatHistory.push(msg);
        if (chatHistory.length > 50) chatHistory.shift();
        io.emit('chat:msg', msg);
      }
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
