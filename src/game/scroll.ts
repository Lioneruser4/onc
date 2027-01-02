import { useRef } from 'react';
import type React from 'react';
import { isForcedLandscape, screenDeltaToGame } from './screen';

// Native touch scrolling is unreliable while the game root is rotated.
// In forced-landscape mode this hook scrolls the element manually with the finger.
export function useRotationScroll() {
  const touchRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const onTouchStart = (e: React.TouchEvent) => {
    const touch = e.changedTouches[0];
    if (touch) touchRef.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!isForcedLandscape()) return;
    const st = touchRef.current;
    if (!st) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (touch.identifier !== st.id) continue;
      const rawDx = touch.clientX - st.x;
      const rawDy = touch.clientY - st.y;
      st.x = touch.clientX;
      st.y = touch.clientY;
      const local = screenDeltaToGame(rawDx, rawDy);
      e.currentTarget.scrollTop -= local.y;
      break;
    }
  };

  const onTouchEnd = () => {
    touchRef.current = null;
  };

  return { onTouchStart, onTouchMove, onTouchEnd };
}
