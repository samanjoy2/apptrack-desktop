import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** True while a CSS media query matches. */
export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** A boolean remembered in localStorage (panel open/closed and similar preferences). */
export function useStoredFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => {
    try { const saved = localStorage.getItem(key); return saved === null ? initial : saved === '1'; } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* preference only */ } }, [key, value]);
  return [value, setValue] as const;
}

/**
 * Moves a highlight pill under the active item of a group (tabs, nav lists). The host gets the class
 * `slide-host` and CSS variables for the pill's box; CSS draws the pill with ::before and animates it.
 * `key` is anything that changes when the active item changes.
 */
export function useSlidingIndicator(host: RefObject<HTMLElement | null>, selector: string, key: unknown) {
  const ready = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    element.classList.add('slide-host');
    const place = () => {
      const active = element.querySelector<HTMLElement>(selector);
      if (!active) { element.dataset.indicator = 'off'; return; }
      element.style.setProperty('--ix', active.offsetLeft + 'px');
      element.style.setProperty('--iy', active.offsetTop + 'px');
      element.style.setProperty('--iw', active.offsetWidth + 'px');
      element.style.setProperty('--ih', active.offsetHeight + 'px');
      element.dataset.indicator = 'on';
    };
    place();
    // Place the pill without animating the first time a host appears, then animate every later move.
    if (ready.current !== element) { ready.current = element; requestAnimationFrame(() => { element.dataset.ready = 'true'; }); }
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [host, selector, key]);
}

/** A number that eases from its previous value to the new one. */
export function CountUp({ value, duration = 900 }: { value: number; duration?: number }) {
  const [shown, setShown] = useState(() => reducedMotion() ? value : 0);
  const current = useRef(shown);
  useEffect(() => {
    if (reducedMotion()) { current.current = value; setShown(value); return; }
    const from = current.current;
    if (from === value) return;
    const start = performance.now();
    let frame = 0;
    const tick = (time: number) => {
      const progress = Math.min(1, (time - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 4);
      const next = Math.round(from + (value - from) * eased);
      current.current = next;
      setShown(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return <>{shown}</>;
}
