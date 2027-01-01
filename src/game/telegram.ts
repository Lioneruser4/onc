export interface PlayerIdentity {
  playerId: string;
  name: string;
  initData: string;
  fromTelegram: boolean;
}

interface TelegramWebApp {
  ready?: () => void;
  expand?: () => void;
  requestFullscreen?: () => void;
  disableVerticalSwipes?: () => void;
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

export function tryLockLandscape(): void {
  try {
    const orient = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
    if (orient && typeof orient.lock === 'function') {
      void orient.lock('landscape').catch(() => {});
    }
  } catch {
    // Orientation lock may not be permitted outside user gesture
  }
}

export function initTelegramFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    try {
      tg.ready?.();
      tg.expand?.();
      tg.disableVerticalSwipes?.();
      tg.requestFullscreen?.();
    } catch {
      // Fallback cleanly in older Telegram clients
    }
  }
  tryLockLandscape();
}

export function requestBrowserFullscreen(): void {
  const tg = window.Telegram?.WebApp;
  if (tg?.requestFullscreen) {
    try {
      tg.requestFullscreen();
      tryLockLandscape();
      return;
    } catch {
      // Fall through to standard Fullscreen API
    }
  }
  try {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().then(() => tryLockLandscape()).catch(() => {});
    } else {
      void document.exitFullscreen?.();
    }
  } catch {
    // Ignore unsupported environments
  }
}

export function getPlayerIdentity(): PlayerIdentity {
  const tg = window.Telegram?.WebApp;
  const tgUser = tg?.initDataUnsafe?.user;

  if (tgUser && tgUser.id) {
    const playerId = sanitizeId(`tg_${tgUser.id}`);
    const fullName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim();
    const name = sanitizeName(tgUser.username || fullName || `User${tgUser.id}`);
    return {
      playerId,
      name,
      initData: tg?.initData || '',
      fromTelegram: true,
    };
  }

  // Persistent web identity for GitHub Pages / desktop testing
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
