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

interface PlayerState {
  socketId: string;
  playerId: string;
  name: string;
  clanName: string;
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

        const state: PlayerState = {
          socketId: socket.id,
          playerId,
          name,
          clanName,
          x: Number.isFinite(payload?.x) ? Number(payload.x) : 0.5,
          y: Number.isFinite(payload?.y) ? Number(payload.y) : 7.05,
          z: Number.isFinite(payload?.z) ? Number(payload.z) : 6.5,
          yaw: 0,
          pitch: 0,
          moving: false,
          speaking: false,
          hasBed: Boolean(payload?.hasBed),
          bedX: Number.isFinite(payload?.bedX) ? Math.round(Number(payload.bedX)) : 0,
          bedY: Number.isFinite(payload?.bedY) ? Math.round(Number(payload.bedY)) : 7,
          bedZ: Number.isFinite(payload?.bedZ) ? Math.round(Number(payload.bedZ)) : 0,
        };

        players.set(socket.id, state);

        // Send snapshot of existing online players + recent chat + session block deltas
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
        });

        socket.broadcast.emit('player:joined', state);
      },
    );

    socket.on(
      'player:meta',
      (payload: { name?: string; clanName?: string; hasBed?: boolean; bedX?: number; bedY?: number; bedZ?: number }) => {
        const p = players.get(socket.id);
        if (!p) return;
        if (typeof payload?.name === 'string') {
          const clean = sanitizeText(payload.name, 28);
          if (clean) p.name = clean;
        }
        if (typeof payload?.clanName === 'string') {
          p.clanName = sanitizeText(payload.clanName, 20);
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
        p.y = Math.max(0, Math.min(90, payload.y));
        p.z = Math.max(-130, Math.min(130, payload.z));
        p.yaw = Number.isFinite(payload.yaw) ? payload.yaw : 0;
        p.pitch = Number.isFinite(payload.pitch) ? payload.pitch : 0;
        p.moving = Boolean(payload.moving);
        if (typeof payload.speaking === 'boolean') p.speaking = payload.speaking;
        socket.broadcast.emit('player:moved', {
          socketId: socket.id,
          x: p.x,
          y: p.y,
          z: p.z,
          yaw: p.yaw,
          pitch: p.pitch,
          moving: p.moving,
          speaking: p.speaking,
        });
      },
    );

    socket.on('player:swing', () => {
      socket.broadcast.emit('player:swung', { socketId: socket.id });
    });

    socket.on('block:set', (payload: { wx: number; wy: number; wz: number; blockId: number }) => {
      const wx = Math.floor(Number(payload?.wx));
      const wy = Math.floor(Number(payload?.wy));
      const wz = Math.floor(Number(payload?.wz));
      const blockId = Math.floor(Number(payload?.blockId));
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
      if (wx < -128 || wx > 127 || wz < -128 || wz > 127 || wy < 1 || wy >= 48) return;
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
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
