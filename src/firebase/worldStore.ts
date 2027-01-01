import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './config';

const LOCAL_STORAGE_KEY = 'craftworld_voxel_deltas_v2';
const LOCAL_PROFILE_KEY = 'craftworld_profile_v2';
const MAX_ENCODED_LEN = 180000;

export interface ChunkDeltaMap {
  [chunkKey: string]: string; // "idx:blockId,idx:blockId"
}

export interface PlayerProfile {
  playerId: string;
  name: string;
  clanId: string;
  clanName: string;
  skin?: string;
  economyJson?: string;
  hasBed: boolean;
  bedX: number;
  bedY: number;
  bedZ: number;
}

export interface ClanRecord {
  clanId: string;
  name: string;
  ownerId: string;
  ownerName: string;
  memberCount: number;
}

export interface RaidAlertRecord {
  id: string;
  victimId: string;
  attackerId: string;
  attackerName: string;
  attackerClan: string;
  kind: 'bed_destroyed' | 'house_damaged';
  count: number;
  seen: boolean;
}

export function encodeChunkDeltas(entries: Map<number, number>): string {
  if (entries.size === 0) return '';
  const parts: string[] = [];
  entries.forEach((blockId, idx) => {
    parts.push(`${idx}:${blockId}`);
  });
  return parts.join(',');
}

export function decodeChunkDeltas(encoded: string): Map<number, number> {
  const map = new Map<number, number>();
  if (!encoded) return map;
  const pairs = encoded.split(',');
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    const colon = pair.indexOf(':');
    if (colon <= 0) continue;
    const idx = Number(pair.slice(0, colon));
    const blockId = Number(pair.slice(colon + 1));
    if (Number.isInteger(idx) && Number.isInteger(blockId) && idx >= 0 && blockId >= 0) {
      map.set(idx, blockId);
    }
  }
  return map;
}

export function parseChunkKey(chunkKey: string): { cx: number; cz: number } | null {
  const parts = chunkKey.split('_');
  if (parts.length !== 2) return null;
  const cx = Number(parts[0]);
  const cz = Number(parts[1]);
  if (!Number.isInteger(cx) || !Number.isInteger(cz)) return null;
  return { cx, cz };
}

export function makeClanId(name: string): string {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return clean || `clan_${Math.random().toString(36).slice(2, 8)}`;
}

// Local instant backup
function playerStorageKey(baseKey: string, playerId?: string): string {
  return playerId ? `${baseKey}_${playerId}` : baseKey;
}

export function loadLocalDeltas(playerId?: string): ChunkDeltaMap {
  try {
    const key = playerStorageKey(LOCAL_STORAGE_KEY, playerId);
    let raw = window.localStorage.getItem(key);
    if (!raw && playerId) {
      raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) window.localStorage.setItem(key, raw);
    }
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: ChunkDeltaMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && parseChunkKey(k)) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveLocalDeltas(deltas: ChunkDeltaMap, playerId?: string): void {
  try {
    window.localStorage.setItem(playerStorageKey(LOCAL_STORAGE_KEY, playerId), JSON.stringify(deltas));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalDeltas(playerId?: string): void {
  try {
    window.localStorage.removeItem(playerStorageKey(LOCAL_STORAGE_KEY, playerId));
  } catch {
    // Ignore
  }
}

export function loadLocalProfile(playerId?: string): Partial<PlayerProfile> | null {
  try {
    const key = playerId ? `${LOCAL_PROFILE_KEY}_${playerId}` : LOCAL_PROFILE_KEY;
    const raw = window.localStorage.getItem(key) ?? (playerId ? null : window.localStorage.getItem(LOCAL_PROFILE_KEY));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    if (playerId && parsed.playerId && parsed.playerId !== playerId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveLocalProfile(profile: PlayerProfile): void {
  try {
    window.localStorage.setItem(`${LOCAL_PROFILE_KEY}_${profile.playerId}`, JSON.stringify(profile));
  } catch {
    // Ignore
  }
}

function timestampMillis(value: unknown): number {
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return 0;
}

// Migrate account-specific chunks created by older clients into one canonical world.
export async function loadSharedChunks(playerId: string): Promise<ChunkDeltaMap> {
  const path = 'shared_chunks';
  try {
    const sharedSnap = await getDocs(collection(db, path));
    const playerSnap = await getDocs(collection(db, 'players', playerId, 'world_chunks')).catch((err) => {
      console.error('Could not read legacy account world chunks; using the shared world.', err);
      return null;
    });
    const chunks = new Map<string, { data: Record<string, unknown>; updatedAt: number; fromPlayer: boolean }>();
    sharedSnap.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      if (typeof data.encodedDeltas === 'string') {
        chunks.set(docSnap.id, { data, updatedAt: timestampMillis(data.updatedAt), fromPlayer: false });
      }
    });
    playerSnap?.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const current = chunks.get(docSnap.id);
      if (typeof data.encodedDeltas === 'string' && (!current || timestampMillis(data.updatedAt) >= current.updatedAt)) {
        chunks.set(docSnap.id, { data, updatedAt: timestampMillis(data.updatedAt), fromPlayer: true });
      }
    });

    const result: ChunkDeltaMap = {};
    const migrated = Array.from(chunks.entries()).filter(([, chunk]) => chunk.fromPlayer);
    chunks.forEach(({ data }, key) => {
      result[key] = data.encodedDeltas as string;
    });

    try {
      for (let offset = 0; offset < migrated.length; offset += 450) {
        const batch = writeBatch(db);
        for (const [key, chunk] of migrated.slice(offset, offset + 450)) {
          batch.set(doc(db, path, key), {
            ...chunk.data,
            updatedBy: playerId.slice(0, 48),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    } catch (err) {
      console.error('Could not migrate legacy account chunks into the shared world.', err);
    }
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveSharedDirtyChunks(
  playerId: string,
  dirtyChunks: Map<string, Map<number, number>>,
): Promise<void> {
  if (dirtyChunks.size === 0) return;
  const path = 'shared_chunks';
  try {
    const writes: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
    dirtyChunks.forEach((entries, chunkKey) => {
      const coords = parseChunkKey(chunkKey);
      if (!coords) return;
      const encoded = encodeChunkDeltas(entries);
      if (encoded.length > MAX_ENCODED_LEN) return;
      const ref = doc(db, path, chunkKey);
      writes.push({
        ref,
        data: {
          cx: coords.cx,
          cz: coords.cz,
          encodedDeltas: encoded,
          count: entries.size,
          updatedBy: playerId.slice(0, 48),
          updatedAt: serverTimestamp(),
        },
      });
    });
    for (let offset = 0; offset < writes.length; offset += 450) {
      const batch = writeBatch(db);
      for (const write of writes.slice(offset, offset + 450)) {
        batch.set(write.ref, write.data);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// Player profiles (tiny doc: name, clan, saved bed position)
export async function loadPlayerProfile(playerId: string): Promise<PlayerProfile | null> {
  const path = `players/${playerId}`;
  try {
    const snap = await getDoc(doc(db, 'players', playerId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      playerId: String(d.playerId || playerId),
      name: String(d.name || 'Oyunçu'),
      clanId: String(d.clanId || ''),
      clanName: String(d.clanName || ''),
      skin: typeof d.skin === 'string' ? d.skin : '',
      economyJson: typeof d.economyJson === 'string' ? d.economyJson : '',
      hasBed: Boolean(d.hasBed),
      bedX: Number(d.bedX || 0),
      bedY: Number(d.bedY || 23),
      bedZ: Number(d.bedZ || 0),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function savePlayerProfile(profile: PlayerProfile): Promise<void> {
  saveLocalProfile(profile);
  const path = `players/${profile.playerId}`;
  try {
    await setDoc(doc(db, 'players', profile.playerId), {
      playerId: profile.playerId.slice(0, 48),
      name: profile.name.slice(0, 32) || 'Oyunçu',
      clanId: profile.clanId.slice(0, 40),
      clanName: profile.clanName.slice(0, 20),
      skin: (profile.skin || '').slice(0, 42),
      economyJson: (profile.economyJson || '').slice(0, 1024),
      hasBed: Boolean(profile.hasBed),
      bedX: Math.max(-512, Math.min(512, Math.round(profile.bedX))),
      bedY: Math.max(0, Math.min(128, Math.round(profile.bedY))),
      bedZ: Math.max(-512, Math.min(512, Math.round(profile.bedZ))),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadAllPlayerBeds(): Promise<PlayerProfile[]> {
  const path = 'players';
  try {
    const snap = await getDocs(collection(db, path));
    const list: PlayerProfile[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d.hasBed) {
        list.push({
          playerId: String(d.playerId || docSnap.id),
          name: String(d.name || 'Oyunçu'),
          clanId: String(d.clanId || ''),
          clanName: String(d.clanName || ''),
          hasBed: true,
          bedX: Number(d.bedX || 0),
          bedY: Number(d.bedY || 7),
          bedZ: Number(d.bedZ || 0),
        });
      }
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// Permanent Clans (never deleted!)
export async function loadAllClans(): Promise<ClanRecord[]> {
  const path = 'clans';
  try {
    const snap = await getDocs(collection(db, path));
    const list: ClanRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      list.push({
        clanId: String(d.clanId || docSnap.id),
        name: String(d.name || ''),
        ownerId: String(d.ownerId || ''),
        ownerName: String(d.ownerName || ''),
        memberCount: Number(d.memberCount || 1),
      });
    });
    return list.sort((a, b) => b.memberCount - a.memberCount);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPermanentClan(
  rawName: string,
  ownerId: string,
  ownerName: string,
): Promise<ClanRecord> {
  const cleanName = rawName.trim().slice(0, 20);
  if (cleanName.length < 2) throw new Error('Klan adı ən az 2 hərf olmalıdır.');
  const clanId = makeClanId(cleanName);
  const path = `clans/${clanId}`;
  try {
    const ref = doc(db, 'clans', clanId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const d = existing.data();
      await updateDoc(ref, { memberCount: increment(1) });
      return {
        clanId,
        name: String(d.name || cleanName),
        ownerId: String(d.ownerId || ownerId),
        ownerName: String(d.ownerName || ownerName),
        memberCount: Number(d.memberCount || 0) + 1,
      };
    }
    const record: ClanRecord = {
      clanId,
      name: cleanName,
      ownerId: ownerId.slice(0, 48),
      ownerName: ownerName.slice(0, 32),
      memberCount: 1,
    };
    await setDoc(ref, {
      ...record,
      createdAt: serverTimestamp(),
    });
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateClanMemberCount(clanId: string, delta: number): Promise<void> {
  if (!clanId) return;
  const path = `clans/${clanId}`;
  try {
    const ref = doc(db, 'clans', clanId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const next = Math.max(0, Number(snap.data().memberCount || 0) + delta);
    if (next <= 0) {
      // No members left: the clan disappears
      await deleteDoc(ref);
      return;
    }
    await updateDoc(ref, { memberCount: next });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Close a clan directly (owner or admin)
export async function deleteClanById(clanId: string): Promise<void> {
  if (!clanId) return;
  const path = `clans/${clanId}`;
  try {
    await deleteDoc(doc(db, 'clans', clanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Remove a player from their clan (admin action)
export async function clearPlayerClan(playerId: string): Promise<void> {
  if (!playerId) return;
  const path = `players/${playerId}`;
  try {
    const ref = doc(db, 'players', playerId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, {
      clanId: '',
      clanName: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Raid / House Destruction Alerts
export async function recordRaidAlert(
  victimId: string,
  attackerId: string,
  attackerName: string,
  attackerClan: string,
  kind: 'bed_destroyed' | 'house_damaged',
): Promise<void> {
  const alertId = `${victimId}_${attackerId}_${kind}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const path = `raid_alerts/${alertId}`;
  try {
    const ref = doc(db, 'raid_alerts', alertId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        attackerName: attackerName.slice(0, 32),
        attackerClan: attackerClan.slice(0, 20),
        count: Math.min(100000, Number(snap.data().count || 0) + 1),
        seen: false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        victimId: victimId.slice(0, 48),
        attackerId: attackerId.slice(0, 48),
        attackerName: attackerName.slice(0, 32),
        attackerClan: attackerClan.slice(0, 20),
        kind,
        count: 1,
        seen: false,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadUnseenRaids(victimId: string): Promise<RaidAlertRecord[]> {
  const path = 'raid_alerts';
  try {
    const q = query(collection(db, path), where('victimId', '==', victimId), where('seen', '==', false));
    const snap = await getDocs(q);
    const list: RaidAlertRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      list.push({
        id: docSnap.id,
        victimId: String(d.victimId),
        attackerId: String(d.attackerId),
        attackerName: String(d.attackerName || 'Naməlum'),
        attackerClan: String(d.attackerClan || ''),
        kind: d.kind === 'bed_destroyed' ? 'bed_destroyed' : 'house_damaged',
        count: Number(d.count || 1),
        seen: Boolean(d.seen),
      });
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function markRaidsSeen(alerts: RaidAlertRecord[]): Promise<void> {
  if (alerts.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const a of alerts) {
      batch.update(doc(db, 'raid_alerts', a.id), {
        seen: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Non-blocking cleanup
  }
}

// Persistent world objects (20-slot chests, custom signs, clan flags — never deleted!)
export async function saveWorldObject(
  kind: 'chest' | 'sign' | 'flag',
  coordKey: string,
  payload: unknown,
  playerId: string,
): Promise<void> {
  const safeKey = `${kind}_${coordKey}`.replace(/[^a-zA-Z0-9_,-]/g, '').slice(0, 64);
  const path = `world_objects/${safeKey}`;
  try {
    await setDoc(doc(db, 'world_objects', safeKey), {
      kind,
      payloadJson: JSON.stringify(payload).slice(0, 8000),
      updatedBy: playerId.slice(0, 48),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadAllWorldObjects(playerId: string): Promise<{
  chests: Record<string, unknown>;
  signs: Record<string, unknown>;
  flags: Record<string, unknown>;
}> {
  const out = { chests: {} as Record<string, unknown>, signs: {} as Record<string, unknown>, flags: {} as Record<string, unknown> };
  try {
    const legacySnap = await getDocs(collection(db, 'world_objects'));
    const playerSnap = await getDocs(collection(db, 'players', playerId, 'world_objects')).catch((err) => {
      console.error('Could not read legacy account world objects; using shared objects.', err);
      return null;
    });
    const records = new Map<string, { data: Record<string, unknown>; updatedAt: number; fromPlayer: boolean }>();
    legacySnap.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      records.set(docSnap.id, { data, updatedAt: timestampMillis(data.updatedAt), fromPlayer: false });
    });
    const migrated: Array<[string, Record<string, unknown>]> = [];
    playerSnap?.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const current = records.get(docSnap.id);
      if (!current || timestampMillis(data.updatedAt) >= current.updatedAt) {
        records.set(docSnap.id, { data, updatedAt: timestampMillis(data.updatedAt), fromPlayer: true });
        migrated.push([docSnap.id, data]);
      }
    });
    const writes = migrated.filter(([key]) => records.get(key)?.fromPlayer);
    try {
      for (let offset = 0; offset < writes.length; offset += 450) {
        const batch = writeBatch(db);
        for (const [key, data] of writes.slice(offset, offset + 450)) {
          batch.set(doc(db, 'world_objects', key), {
            ...data,
            updatedBy: playerId.slice(0, 48),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    } catch (err) {
      console.error('Could not migrate legacy account world objects.', err);
    }
    records.forEach(({ data: d }, key) => {
        if (typeof d.payloadJson !== 'string') return;
        try {
          const parsed: unknown = JSON.parse(d.payloadJson);
          const rawKey = key.replace(/^(chest|sign|flag)_/, '');
          if (d.kind === 'chest') out.chests[rawKey] = parsed;
          else if (d.kind === 'sign') out.signs[rawKey] = parsed;
          else if (d.kind === 'flag') out.flags[rawKey] = parsed;
        } catch {
          // Skip malformed payload
        }
    });
  } catch (err) {
    console.error('Unable to load saved world objects.', err);
  }
  return out;
}
