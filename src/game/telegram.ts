export interface PlayerIdentity {
  playerId: string;
  name: string;
  initData: string;
  fromTelegram: boolean;
}

interface SafeInset {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

interface TelegramWebApp {
  ready?: () => void;
  expand?: () => void;
  requestFullscreen?: () => void;
  exitFullscreen?: () => void;
  disableVerticalSwipes?: () => void;
  lockOrientation?: (orientation?: 'portrait' | 'landscape') => void;
  isVersionAtLeast?: (version: string) => boolean;
  isFullscreen?: boolean;
  safeAreaInset?: SafeInset;
  contentSafeAreaInset?: SafeInset;
  onEvent?: (event: string, cb: () => void) => void;
  offEvent?: (event: string, cb: () => void) => void;
  initData?: string;
  initDataUnsafe?: {
    user?: {
      id?: number;
      username?: string;
      first_name?: string;
      last_name?: string;
      language_code?: string;
    };
  };
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

const LOCAL_ID_KEY = 'craftworld_player_id_v1';
const LOCAL_NAME_KEY = 'craftworld_player_name_v1';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}

function sanitizeName(raw: string): string {
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 28);
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches
  );
}

export function syncTelegramSafeArea(): void {
  const tg = window.Telegram?.WebApp;
  const root = document.documentElement;
  if (tg) {
    const topSafe = (tg.safeAreaInset?.top ?? 0) + (tg.contentSafeAreaInset?.top ?? 0);
    const botSafe = Math.max(tg.safeAreaInset?.bottom ?? 0, tg.contentSafeAreaInset?.bottom ?? 0);
    const leftSafe = Math.max(tg.safeAreaInset?.left ?? 0, tg.contentSafeAreaInset?.left ?? 0);
    const rightSafe = Math.max(tg.safeAreaInset?.right ?? 0, tg.contentSafeAreaInset?.right ?? 0);
    // Keep HUD buttons at the very top edge (just below the phone safe area)
    root.style.setProperty('--tg-top-inset', `${Math.max(4, topSafe + 2)}px`);
    root.style.setProperty('--tg-bottom-inset', `${Math.max(10, botSafe)}px`);
    root.style.setProperty('--tg-left-inset', `${Math.max(10, leftSafe)}px`);
    root.style.setProperty('--tg-right-inset', `${Math.max(10, rightSafe)}px`);
  } else {
    root.style.setProperty('--tg-top-inset', '4px');
    root.style.setProperty('--tg-bottom-inset', '12px');
    root.style.setProperty('--tg-left-inset', '12px');
    root.style.setProperty('--tg-right-inset', '12px');
  }
}

export function tryLockLandscape(): void {
  try {
    const tg = window.Telegram?.WebApp;
    const ok = !tg?.isVersionAtLeast || tg.isVersionAtLeast('8.0');
    if (ok) tg?.lockOrientation?.('landscape');
  } catch {
    // Older Telegram clients do not support orientation lock
  }
  try {
    const orient = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
    if (orient && typeof orient.lock === 'function') {
      void orient.lock('landscape').catch(() => {});
    }
  } catch {
    // Orientation lock may not be permitted in restricted webviews
  }
}

let fullscreenListenersBound = false;

function requestTgFullscreen(tg: TelegramWebApp | undefined): void {
  if (!tg) return;
  try {
    tg.expand?.();
    tg.disableVerticalSwipes?.();
    if ((!tg.isVersionAtLeast || tg.isVersionAtLeast('8.0')) && !tg.isFullscreen) {
      tg.requestFullscreen?.();
    }
  } catch {
    // Ignore older Telegram clients
  }
}

export function initTelegramFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    try {
      tg.ready?.();
      requestTgFullscreen(tg);
      if (!fullscreenListenersBound) {
        fullscreenListenersBound = true;
        tg.onEvent?.('safeAreaChanged', syncTelegramSafeArea);
        tg.onEvent?.('contentSafeAreaChanged', syncTelegramSafeArea);
        tg.onEvent?.('fullscreenChanged', syncTelegramSafeArea);
        tg.onEvent?.('viewportChanged', syncTelegramSafeArea);
      }
    } catch {
      // Fallback cleanly in older Telegram clients
    }
  }
  // Also go fullscreen when opened from any normal browser / Telegram web
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
  } catch {
    // Fullscreen needs a user gesture on some browsers; retried on first tap
  }
  syncTelegramSafeArea();
  tryLockLandscape();
}

export function ensureFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  try {
    tg?.expand?.();
    requestTgFullscreen(tg);
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
  } catch {
    // Ignore restricted frames
  }
  syncTelegramSafeArea();
  tryLockLandscape();
}

export function requestBrowserFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  if (tg?.requestFullscreen) {
    try {
      requestTgFullscreen(tg);
      syncTelegramSafeArea();
      tryLockLandscape();
      return;
    } catch {
      // Fall through to standard Fullscreen API
    }
  }
  try {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().then(() => {
        tryLockLandscape();
        syncTelegramSafeArea();
      }).catch(() => {});
    } else {
      void document.exitFullscreen?.();
    }
  } catch {
    // Ignore unsupported environments
  }
}

interface TgUserLike {
  id?: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
}

// Telegram sometimes loads the script late or only exposes tgWebAppData in the URL.
// Parse both so every device (phone, desktop, web) gets the same tg_<id> account.
function readTelegramFromUrl(): { user: TgUserLike | null; initData: string } {
  try {
    const sources: string[] = [];
    const hash = window.location.hash.replace(/^#/, '');
    const search = window.location.search.replace(/^\?/, '');
    if (hash) sources.push(hash);
    if (search) sources.push(search);
    for (const src of sources) {
      const params = new URLSearchParams(src);
      const raw = params.get('tgWebAppData');
      if (!raw) continue;
      const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
      const inner = new URLSearchParams(decoded);
      const userJson = inner.get('user');
      const initData = decoded;
      if (userJson) {
        try {
          const user = JSON.parse(userJson) as TgUserLike;
          if (user && user.id) return { user, initData };
        } catch {
          // Ignore malformed user payload
        }
      }
      return { user: null, initData };
    }
  } catch {
    // Ignore URL parse errors
  }
  return { user: null, initData: '' };
}

function readTelegramFromInitData(initData: string): TgUserLike | null {
  if (!initData) return null;
  try {
    const userJson = new URLSearchParams(initData).get('user');
    if (!userJson) return null;
    const user = JSON.parse(userJson) as TgUserLike;
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

export function saveManualTelegramId(raw: string): boolean {
  const digits = raw.replace(/[^0-9]/g, '').slice(0, 16);
  if (digits.length < 3) return false;
  try {
    window.localStorage.setItem(LOCAL_ID_KEY, `tg_${digits}`);
    window.localStorage.removeItem(LOCAL_NAME_KEY);
  } catch {
    return false;
  }
  return true;
}

export function getPlayerIdentity(): PlayerIdentity {
  const tg = window.Telegram?.WebApp;
  const urlTg = readTelegramFromUrl();
  const tgInitData = tg?.initData || urlTg.initData || '';
  const tgUser =
    tg?.initDataUnsafe?.user ||
    readTelegramFromInitData(tgInitData) ||
    urlTg.user;

  if (tgUser && tgUser.id) {
    const playerId = sanitizeId(`tg_${tgUser.id}`);
    const fullName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim();
    const name = sanitizeName(tgUser.username || fullName || `User${tgUser.id}`);
    return {
      playerId,
      name,
      initData: tgInitData,
      fromTelegram: true,
    };
  }

  let playerId = '';
  let name = '';
  try {
    playerId = window.localStorage.getItem(LOCAL_ID_KEY) || '';
    name = window.localStorage.getItem(LOCAL_NAME_KEY) || '';
  } catch {
    // Ignore storage errors
  }

  if (!playerId) {
    const rand = Math.random().toString(36).slice(2, 9);
    playerId = `web_${rand}`;
    try {
      window.localStorage.setItem(LOCAL_ID_KEY, playerId);
    } catch {
      // Ignore
    }
  }

  if (!name) {
    const suffix = playerId.slice(-4).toUpperCase();
    name = `İnşaatçı_${suffix}`;
    try {
      window.localStorage.setItem(LOCAL_NAME_KEY, name);
    } catch {
      // Ignore
    }
  }

  return {
    playerId: sanitizeId(playerId),
    name: sanitizeName(name),
    initData: '',
    fromTelegram: false,
  };
}

export function saveLocalPlayerName(name: string): string {
  const clean = sanitizeName(name) || 'Oyunçu';
  try {
    window.localStorage.setItem(LOCAL_NAME_KEY, clean);
  } catch {
    // Ignore
  }
  return clean;
}
