import { isLikelyPhone, syncTelegramSafeArea } from './telegram';

// Force sideways (landscape) play on phones when the OS blocks orientation lock.
// The whole app root is rotated 90deg with CSS; touch coordinates are mapped back.

let forcedLandscape = false;

export function isForcedLandscape(): boolean {
  return forcedLandscape;
}

export function applyScreenRotation(): void {
  const root = document.getElementById('root');
  if (!root) return;
  const portrait = window.innerHeight > window.innerWidth;
  const next = isLikelyPhone() && portrait;
  if (next) {
    root.style.setProperty('--rot-w', `${Math.max(1, window.innerHeight)}px`);
    root.style.setProperty('--rot-h', `${Math.max(1, window.innerWidth)}px`);
  } else {
    root.style.removeProperty('--rot-w');
    root.style.removeProperty('--rot-h');
  }
  if (next === forcedLandscape) {
    syncTelegramSafeArea();
    return;
  }
  forcedLandscape = next;
  root.classList.toggle('force-landscape', next);
  syncTelegramSafeArea();
  window.dispatchEvent(new Event('screenrotationchange'));
}

// Convert a screen-space finger delta into game-space delta
export function screenDeltaToGame(dx: number, dy: number): { x: number; y: number } {
  if (!forcedLandscape) return { x: dx, y: dy };
  return { x: dy, y: -dx };
}

// Convert a screen-space point into percentage position inside the game root
export function screenToGamePercent(clientX: number, clientY: number): { x: number; y: number } {
  if (!forcedLandscape) {
    return {
      x: (clientX / Math.max(1, window.innerWidth)) * 100,
      y: (clientY / Math.max(1, window.innerHeight)) * 100,
    };
  }
  const gameW = Math.max(1, window.innerHeight);
  const gameH = Math.max(1, window.innerWidth);
  return {
    x: (clientY / gameW) * 100,
    y: ((gameH - clientX) / gameH) * 100,
  };
}
