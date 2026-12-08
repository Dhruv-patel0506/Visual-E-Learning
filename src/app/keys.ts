/** Per-page keyboard handler + cleanup, swapped by the router on navigation. */
let handler: ((e: KeyboardEvent) => boolean) | null = null;
let cleanup: (() => void) | null = null;

export function setPageKeys(h: (e: KeyboardEvent) => boolean, onLeave?: () => void) {
  handler = h;
  cleanup = onLeave ?? null;
}
export function leavePage() {
  cleanup?.();
  handler = null;
  cleanup = null;
}
export const pageKey = (e: KeyboardEvent) => handler?.(e) ?? false;
