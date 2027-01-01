export type ControlMode = 'joystick' | 'buttons';

export interface WidgetPos {
  x: number; // percentage 0..100 from left
  y: number; // percentage 0..100 from top
}

export interface HudPreferences {
  controlMode: ControlMode;
  sensitivity: number; // 0.4 .. 2.2
  padScale: number; // 0.7 .. 1.45
  buttonScale: number; // 0.75 .. 1.5
  opacity: number; // 0.4 .. 1.0
  movePos: WidgetPos;
  breakPos: WidgetPos;
  placePos: WidgetPos;
  jumpPos: WidgetPos;
}

export const DEFAULT_HUD_PREFS: HudPreferences = {
  controlMode: 'joystick',
  sensitivity: 1.0,
  padScale: 1.05,
  buttonScale: 1.1,
  opacity: 0.92,
  movePos: { x: 14, y: 74 },
  breakPos: { x: 78, y: 68 },
  placePos: { x: 90, y: 62 },
  jumpPos: { x: 86, y: 78 },
};

const STORAGE_KEY = 'craftworld_hud_prefs_v1';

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
