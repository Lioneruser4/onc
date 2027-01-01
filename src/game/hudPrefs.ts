export type ControlMode = 'joystick' | 'buttons';

export interface WidgetPos {
  x: number; // percentage 0..100 from left
  y: number; // percentage 0..100 from top
}

export interface HudPreferences {
  controlMode: ControlMode;
  sensitivity: number; // 0.4 .. 2.2
  padScale: number; // 0.7 .. 1.4
  buttonScale: number; // 0.75 .. 1.35
  opacity: number; // 0.4 .. 1.0
  movePos: WidgetPos;
  breakPos: WidgetPos;
  placePos: WidgetPos;
  jumpPos: WidgetPos;
}

// Generous non-overlapping side-by-side layout for QIR + QOY + TULLAN below
export const DEFAULT_HUD_PREFS: HudPreferences = {
  controlMode: 'joystick',
  sensitivity: 1.0,
  padScale: 1.0,
  buttonScale: 1.0,
  opacity: 0.92,
  movePos: { x: 15, y: 69 },
  breakPos: { x: 71, y: 60 },
  placePos: { x: 89, y: 60 },
  jumpPos: { x: 80, y: 76 },
};

const STORAGE_KEY = 'craftworld_hud_prefs_v2';

export function loadHudPrefs(): HudPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_HUD_PREFS;
    const parsed = JSON.parse(raw) as Partial<HudPreferences>;
    return {
      ...DEFAULT_HUD_PREFS,
      ...parsed,
      movePos: parsed.movePos ?? DEFAULT_HUD_PREFS.movePos,
      breakPos: parsed.breakPos ?? DEFAULT_HUD_PREFS.breakPos,
      placePos: parsed.placePos ?? DEFAULT_HUD_PREFS.placePos,
      jumpPos: parsed.jumpPos ?? DEFAULT_HUD_PREFS.jumpPos,
    };
  } catch {
    return DEFAULT_HUD_PREFS;
  }
}

export function saveHudPrefs(prefs: HudPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}
