import { useEffect, useRef } from 'react';

const overlays: HTMLElement[] = [];

// Keep keyboard navigation in the topmost surface. Nested dialogs own Escape.
export function useOverlay<T extends HTMLElement>(open: boolean, dismiss: () => void) {
  const ref = useRef<T>(null);
  const close = useRef(dismiss);
  close.current = dismiss;
  useEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    overlays.push(root);
    const previous = document.activeElement;
    const controls = () => Array.from(root.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
    )).filter(item => item.getClientRects().length && getComputedStyle(item).visibility === 'visible');
    if (!root.contains(previous)) {
      const first = root.querySelector<HTMLElement>('[data-initial-focus]') || controls()[0] || root;
      first.focus({ preventScroll: true });
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || overlays[overlays.length - 1] !== root) return;
      // A panel change can unmount the focused button, moving focus to body.
      if (event.target !== document.body && !root.contains(event.target as Node)) return;
      if (root.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === 'Tab') {
        const items = controls();
        const first = items[0], last = items[items.length - 1];
        if (!first || document.activeElement === root || document.activeElement === document.body ||
            document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      overlays.splice(overlays.indexOf(root), 1);
      if (previous instanceof HTMLElement && previous.isConnected &&
          (document.activeElement === document.body || root.contains(document.activeElement))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);
  return ref;
}
