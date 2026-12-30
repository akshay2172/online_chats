import { useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useOverlay } from '../utils/useOverlay';

interface Props {
  anchor: HTMLElement;
  label: string;
  close: () => void;
  children: ReactNode;
  picker?: boolean;
}

// Render outside the scroll container. Re-measure when the keyboard, zoom,
// scroll position or a lazily loaded picker changes the available space.
export default function MessagePopover({ anchor, label, close, children, picker }: Props) {
  const ref = useOverlay<HTMLDivElement>(true, close);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !anchor) return;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const x = (viewport?.offsetLeft ?? 0) + 8;
      const y = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? window.innerWidth) - 16;
      const height = (viewport?.height ?? window.innerHeight) - 16;
      panel.style.width = Math.min(picker ? 320 : 240, width) + 'px';
      panel.style.maxHeight = Math.min(410, height) + 'px';
      const left = rect.left + rect.width / 2 > x + width / 2
        ? rect.left - panel.offsetWidth - 4 : rect.right + 4;
      panel.style.left = Math.max(x, Math.min(left, x + width - panel.offsetWidth)) + 'px';
      panel.style.top = Math.max(y, Math.min(rect.top, y + height - panel.offsetHeight)) + 'px';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    viewport?.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      viewport?.removeEventListener('resize', position);
    };
  }, [anchor, picker, ref]);

  return createPortal(
    <div ref={ref} role="dialog" tabIndex={-1} aria-label={label}
      onClick={event => event.stopPropagation()}
      className="orbit-popover theme-menu fixed z-[110] overflow-y-auto overscroll-contain rounded-xl border py-1 shadow-xl">
      {children}
    </div>, document.body,
  );
}
