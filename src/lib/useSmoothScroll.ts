import Lenis from "lenis";
import { useCallback, useEffect, useRef, type RefObject } from "react";

const KEEP_PX = 24; // left above what is kept in view

/**
 * Eases wheel scrolling inside `box` (its first child is the content). Touch
 * scrolling stays the browser's own, and reduced motion turns the easing off.
 * Returns a function that glides down to the end, but not past the top of `keep`.
 */
export function useSmoothScroll(box: RefObject<HTMLElement | null>, active = true) {
  const lenis = useRef<Lenis | null>(null);
  const plain = useRef<HTMLElement | null>(null); // the same box, for when there is no easing

  useEffect(() => {
    const wrapper = box.current;
    plain.current = wrapper;
    const content = wrapper?.firstElementChild;
    if (!active || !wrapper || !content || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const scroller = new Lenis({ wrapper, content, lerp: 0.28, autoRaf: true, autoResize: false });
    // Its own watcher waits for the size to settle, which an answer being written never does.
    const sizes = new ResizeObserver(() => scroller.resize());
    sizes.observe(wrapper);
    sizes.observe(content);
    lenis.current = scroller;
    return () => {
      lenis.current = null;
      sizes.disconnect();
      scroller.destroy();
    };
  }, [box, active]);

  return useCallback((keep?: Element | null) => {
    const wrapper = plain.current;
    if (!wrapper) return;
    lenis.current?.resize(); // text added just now has not been measured yet
    const end = wrapper.scrollHeight - wrapper.clientHeight;
    const top = keep ? keep.getBoundingClientRect().top - wrapper.getBoundingClientRect().top + wrapper.scrollTop - KEEP_PX : end;
    const target = Math.min(end, top);
    if (target <= wrapper.scrollTop) return; // never back up
    if (lenis.current) lenis.current.scrollTo(target);
    else wrapper.scrollTo({ top: target });
  }, []);
}
