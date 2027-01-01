// Block browser pinch-zoom, double-tap zoom and long-press menus on phones.
// Scrolling inside modal lists and typing in inputs still works.

let installed = false;

function isScrollableOrEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return true;
  let node: Element | null = target;
  while (node && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const oy = style.overflowY;
    const ox = style.overflowX;
    if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 2) return true;
    if ((ox === 'auto' || ox === 'scroll') && node.scrollWidth > node.clientWidth + 2) return true;
    node = node.parentElement;
  }
  return false;
}

export function installTouchGuards(): () => void {
  if (installed) return () => {};
  installed = true;

  const onTouchStart = (e: TouchEvent) => {
    // Never allow pinch / multi-finger browser gestures
    if (e.touches.length > 1) e.preventDefault();
  };
  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length > 1 || !isScrollableOrEditable(e.target)) e.preventDefault();
  };
  const onGesture = (e: Event) => e.preventDefault();
  const onContextMenu = (e: MouseEvent) => {
    if (!isScrollableOrEditable(e.target)) e.preventDefault();
  };
  const onDblClick = (e: MouseEvent) => {
    if (!isScrollableOrEditable(e.target)) e.preventDefault();
  };

  document.addEventListener('touchstart', onTouchStart, { passive: false });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('gesturestart', onGesture);
  document.addEventListener('gesturechange', onGesture);
  document.addEventListener('gestureend', onGesture);
  document.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('dblclick', onDblClick);

  return () => {
    installed = false;
    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('gesturestart', onGesture);
    document.removeEventListener('gesturechange', onGesture);
    document.removeEventListener('gestureend', onGesture);
    document.removeEventListener('contextmenu', onContextMenu);
    document.removeEventListener('dblclick', onDblClick);
  };
}
