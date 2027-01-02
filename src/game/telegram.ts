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
  requestFullscreen?: () => void | Promise<void>;
  disableVerticalSwipes?: () => void;
  lockOrientation?: () => void;
  unlockOrientation?: () => void;
  isVersionAtLeast?: (version: string) => boolean;
  isFullscreen?: boolean;
  platform?: string;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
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

export const OWNER_TELEGRAM_ID = '976640409';
export const OWNER_PLAYER_ID = `tg_${OWNER_TELEGRAM_ID}`;

export function isOwnerPlayer(playerId: string): boolean {
  return playerId === OWNER_PLAYER_ID;
}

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

// Telegram mobile WebView can report 0 touch points on some Android phones,
// so also detect the Telegram platform and the mobile user agent.
export function isTelegramMobile(): boolean {
  const platform = (window.Telegram?.WebApp?.platform || '').toLowerCase();
  if (!platform) return false;
  return platform === 'ios' || platform === 'android' || platform === 'android_x' || platform === 'webrtc';
}

export function isLikelyPhone(): boolean {
  if (typeof window === 'undefined') return false;
  if (isTouchDevice()) return true;
  if (isTelegramMobile()) return true;
  try {
    return /iPhone|iPod|Android|Mobile/i.test(navigator.userAgent || '');
  } catch {
    return false;
  }
}

export function syncTelegramSafeArea(): void {
  const tg = window.Telegram?.WebApp;
  const root = document.documentElement;
  const rotatedPortrait = isTouchDevice() && window.innerHeight > window.innerWidth;
  if (tg) {
    const rawTop = (tg.safeAreaInset?.top ?? 0) + (tg.contentSafeAreaInset?.top ?? 0);
    const rawBot = Math.max(tg.safeAreaInset?.bottom ?? 0, tg.contentSafeAreaInset?.bottom ?? 0);
    const rawLeft = Math.max(tg.safeAreaInset?.left ?? 0, tg.contentSafeAreaInset?.left ?? 0);
    const rawRight = Math.max(tg.safeAreaInset?.right ?? 0, tg.contentSafeAreaInset?.right ?? 0);
    if (rotatedPortrait) {
      // Root is rotated 90deg clockwise: portrait top maps to game left edge, portrait bottom to game right edge
      root.style.setProperty('--tg-top-inset', `${Math.max(8, rawRight + 6)}px`);
      root.style.setProperty('--tg-bottom-inset', `${Math.max(10, rawLeft + 6)}px`);
      root.style.setProperty('--tg-left-inset', `${Math.max(12, rawTop + 4)}px`);
      root.style.setProperty('--tg-right-inset', `${Math.max(12, rawBot + 6)}px`);
    } else {
      root.style.setProperty('--tg-top-inset', `${Math.max(6, rawTop + 4)}px`);
      root.style.setProperty('--tg-bottom-inset', `${Math.max(10, rawBot)}px`);
      root.style.setProperty('--tg-left-inset', `${Math.max(10, rawLeft)}px`);
      root.style.setProperty('--tg-right-inset', `${Math.max(10, rawRight)}px`);
    }
  } else {
    root.style.setProperty('--tg-top-inset', '6px');
    root.style.setProperty('--tg-bottom-inset', '12px');
    root.style.setProperty('--tg-left-inset', '12px');
    root.style.setProperty('--tg-right-inset', '12px');
  }
}

let orientationLockAttempted = false;

export function lockIfLandscape(): void {
  const tg = window.Telegram?.WebApp;
  if (tg && window.innerWidth > window.innerHeight) {
    try {
      tg.lockOrientation?.();
    } catch {
      // Ignore on unsupported clients
    }
  }
}

export function tryLockLandscape(): void {
  const tg = window.Telegram?.WebApp;
  // Already physically landscape -> lock Telegram container here so it stays sideways
  if (window.innerWidth > window.innerHeight) {
    lockIfLandscape();
    return;
  }

  // CRITICAL: tg.lockOrientation() freezes the CURRENT orientation!
  // If we are still portrait, UNLOCK first so the WebView is actually allowed to rotate sideways.
  try {
    tg?.unlockOrientation?.();
  } catch {
    // Older Telegram clients do not support unlockOrientation
  }

  const attemptLock = () => {
    try {
      const orient = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
      if (orient && typeof orient.lock === 'function') {
        void orient
          .lock('landscape')
          .then(() => {
            orientationLockAttempted = true;
            window.setTimeout(lockIfLandscape, 150);
          })
          .catch(() => {
            // Try again once fullscreen settles
          });
      }
    } catch {
      // Restricted webview
    }
  };

  attemptLock();
  if (!orientationLockAttempted) {
    window.setTimeout(() => {
      if (window.innerWidth > window.innerHeight) lockIfLandscape();
      else attemptLock();
    }, 280);
  }
}

let fullscreenListenersBound = false;
let browserFullscreenRequestPending = false;
let telegramFullscreenRequestPending = false;

function requestBrowserDocumentFullscreen(): void {
  if (document.fullscreenElement || browserFullscreenRequestPending) return;
  try {
    const request = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    if (!request) return;
    browserFullscreenRequestPending = true;
    void request.catch(() => {}).finally(() => {
      browserFullscreenRequestPending = false;
    });
  } catch {
    browserFullscreenRequestPending = false;
  }
}

function requestTelegramFullscreen(tg: TelegramWebApp): boolean {
  if (tg.isFullscreen || telegramFullscreenRequestPending) return true;
  try {
    tg.expand?.();
    if (typeof tg.requestFullscreen !== 'function') return true;
    const request = tg.requestFullscreen();
    telegramFullscreenRequestPending = true;
    if (request && typeof request.then === 'function') {
      void request.catch(() => {}).finally(() => {
        telegramFullscreenRequestPending = false;
      });
    } else {
      window.setTimeout(() => {
        telegramFullscreenRequestPending = false;
      }, 500);
    }
    return true;
  } catch {
    telegramFullscreenRequestPending = false;
    return false;
  }
}

export function initTelegramFullscreen(onViewportChange?: () => void): void {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    try {
      tg.ready?.();
      tg.disableVerticalSwipes?.();
      tg.setHeaderColor?.('#1a222d');
      tg.setBackgroundColor?.('#1a222d');
      if (!fullscreenListenersBound) {
        fullscreenListenersBound = true;
        const onChange = () => {
          syncTelegramSafeArea();
          onViewportChange?.();
          if (window.innerWidth > window.innerHeight) lockIfLandscape();
        };
        tg.onEvent?.('safeAreaChanged', onChange);
        tg.onEvent?.('contentSafeAreaChanged', onChange);
        tg.onEvent?.('fullscreenChanged', () => {
          onChange();
          tryLockLandscape();
        });
        tg.onEvent?.('viewportChanged', () => {
          onChange();
          tryLockLandscape();
        });
        tg.onEvent?.('activated', () => {
          requestTelegramFullscreen(tg);
          onChange();
          tryLockLandscape();
        });
      }
    } catch {
      // Fallback cleanly in older Telegram clients
    }
  }
  if (tg) requestTelegramFullscreen(tg);
  else requestBrowserDocumentFullscreen();
  syncTelegramSafeArea();
  onViewportChange?.();
  tryLockLandscape();
}

export function ensureFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  if (tg) requestTelegramFullscreen(tg);
  else requestBrowserDocumentFullscreen();
  syncTelegramSafeArea();
  tryLockLandscape();
}

export function requestBrowserFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    if (requestTelegramFullscreen(tg)) {
      syncTelegramSafeArea();
      tryLockLandscape();
      return;
    }
  }
  try {
    if (!document.fullscreenElement) {
      requestBrowserDocumentFullscreen();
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
    const name = sanitizeName(fullName || tgUser.username || `User${tgUser.id}`);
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
